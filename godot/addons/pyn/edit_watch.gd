@tool
extends RefCounted
## Notices edits and saves of scenes, resources and scripts, and tells which files have unsaved edits.
## It only reads the editor; it never saves, closes or switches anything.

const Rules := preload("rules.gd")

## Emitted again for later edits of the same file.
signal edited(path: String)
signal saved(path: String)

var plugin: EditorPlugin
## Scene path -> history version when it was saved or first seen (a history starts at 1), and whether it was unsaved at the last look.
var _clean := {}
var _unsaved := {}
## Script path -> its text editor.
var _code := {}
var _global_version := 0
var _check_queued := false


func _init(editor_plugin: EditorPlugin) -> void:
	plugin = editor_plugin
	plugin.get_undo_redo().history_changed.connect(_on_history)
	plugin.scene_changed.connect(_on_scene_changed)
	plugin.scene_saved.connect(_on_scene_saved)
	plugin.scene_closed.connect(_on_scene_closed)
	plugin.resource_saved.connect(_on_resource_saved)
	EditorInterface.get_script_editor().editor_script_changed.connect(_on_script_tab)
	_global_version = plugin.get_undo_redo().get_history_undo_redo(0).get_version()
	_on_script_tab(null)
	_on_scene_changed(EditorInterface.get_edited_scene_root())


func is_unsaved(path: String) -> bool:
	if Rules.is_scene(path):
		return _unsaved.get(path, false)
	var code = _code.get(path)
	if is_instance_valid(code):
		return code.get_version() != code.get_saved_version()
	return ResourceLoader.has_cached(path) and EditorInterface.is_object_edited(ResourceLoader.get_cached_ref(path))


func _version_of(root: Node) -> int:
	var manager := plugin.get_undo_redo()
	return manager.get_history_undo_redo(manager.get_object_history_id(root)).get_version()


func _on_scene_changed(root: Node) -> void:
	if root and not root.scene_file_path.is_empty() and not _clean.has(root.scene_file_path):
		_clean[root.scene_file_path] = _version_of(root)


func _on_scene_saved(path: String) -> void:
	var root := EditorInterface.get_edited_scene_root()
	if root and root.scene_file_path == path:
		_clean[path] = _version_of(root)
	else:
		_clean.erase(path)
	_unsaved[path] = false
	saved.emit(path)


func _on_scene_closed(path: String) -> void:
	_clean.erase(path)
	_unsaved.erase(path)


func _on_resource_saved(res: Resource) -> void:
	if _is_file(res.resource_path):
		saved.emit(res.resource_path)


static func _is_file(path: String) -> bool:
	return path.begins_with("res://") and not "::" in path


func _on_history() -> void:
	if not _check_queued:
		_check_queued = true
		_check.call_deferred()


func _check() -> void:
	_check_queued = false
	var root := EditorInterface.get_edited_scene_root()
	if root and not root.scene_file_path.is_empty():
		var path := root.scene_file_path
		_unsaved[path] = _version_of(root) != _clean.get(path, 1)
		if _unsaved[path]:
			edited.emit(path)
	var version := plugin.get_undo_redo().get_history_undo_redo(0).get_version()
	if version != _global_version:
		_global_version = version
		for path in _edited_resources():
			edited.emit(path)


## Files with unsaved edits among the resource in the inspector and those its object stores.
func _edited_resources() -> Array:
	var object := EditorInterface.get_inspector().get_edited_object()
	return stored_resources(object).filter(func(res): return _is_file(res.resource_path) and EditorInterface.is_object_edited(res)) \
		.map(func(res): return res.resource_path)


## The object itself and the values the inspector shows for it. Reading a hidden property can print an error.
static func stored_resources(object: Object) -> Array:
	var found := [object] if object is Resource else []
	const SHOWN := PROPERTY_USAGE_STORAGE | PROPERTY_USAGE_EDITOR
	for property in (object.get_property_list() if object else []):
		if property.type == TYPE_OBJECT and property.usage & SHOWN == SHOWN:
			var value = object.get(property.name)
			if value is Resource:
				found.append(value)
	return found


func _on_script_tab(_script: Script) -> void:
	var editor := EditorInterface.get_script_editor().get_current_editor()
	var code := editor.get_base_editor() as CodeEdit if editor else null
	if code and not code.text_changed.is_connected(_on_code_changed):
		code.text_changed.connect(_on_code_changed)


func _on_code_changed() -> void:
	var editor := EditorInterface.get_script_editor()
	var script := editor.get_current_script()
	if script and _is_file(script.resource_path):
		_code[script.resource_path] = editor.get_current_editor().get_base_editor()
		if is_unsaved(script.resource_path):
			edited.emit(script.resource_path)

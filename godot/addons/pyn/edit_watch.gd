@tool
extends RefCounted
## Notices the first edit and the save of scenes, resources and scripts, and tells which files have unsaved edits.
## It only reads the editor; it never saves, closes or switches anything.

const Rules := preload("rules.gd")

signal first_edit(path: String)
signal saved(path: String)

var plugin: EditorPlugin
## Scene path -> history version when it was saved or first seen (a history starts at 1), and whether it was unsaved at the last look.
var _clean := {}
var _was := {}
## Resource and script paths with unsaved edits.
var _edited := {}
var _global_version := 0
var _hooked := {}
var _check_queued := false


func _init(editor_plugin: EditorPlugin) -> void:
	plugin = editor_plugin


func attach() -> void:
	plugin.get_undo_redo().history_changed.connect(_on_history)
	plugin.scene_changed.connect(_on_scene_changed)
	plugin.scene_saved.connect(_on_scene_saved)
	plugin.scene_closed.connect(_on_scene_closed)
	plugin.resource_saved.connect(_on_resource_saved)
	EditorInterface.get_script_editor().editor_script_changed.connect(_on_script_tab)
	_global_version = plugin.get_undo_redo().get_history_undo_redo(0).get_version()
	_on_script_tab(null)
	_on_scene_changed(EditorInterface.get_edited_scene_root())


func detach() -> void:
	_disconnect(plugin.get_undo_redo().history_changed, _on_history)
	_disconnect(plugin.scene_changed, _on_scene_changed)
	_disconnect(plugin.scene_saved, _on_scene_saved)
	_disconnect(plugin.scene_closed, _on_scene_closed)
	_disconnect(plugin.resource_saved, _on_resource_saved)
	_disconnect(EditorInterface.get_script_editor().editor_script_changed, _on_script_tab)
	for id in _hooked:
		var code := instance_from_id(id) as CodeEdit
		if code:
			_disconnect(code.text_changed, _on_code_changed.bind(code))


func _disconnect(signal_: Signal, method: Callable) -> void:
	if signal_.is_connected(method):
		signal_.disconnect(method)


## How the file is open in the editor.
func level_of(path: String) -> int:
	if Rules.is_scene(path):
		if not path in EditorInterface.get_open_scenes():
			return Rules.Level.CLOSED
		return Rules.Level.UNSAVED if _scene_unsaved(path) else Rules.Level.OPEN
	return Rules.Level.UNSAVED if _edited.has(path) else Rules.Level.CLOSED


func _version_of(root: Node) -> int:
	var manager := plugin.get_undo_redo()
	return manager.get_history_undo_redo(manager.get_object_history_id(root)).get_version()


## From 4.7 the editor says which scenes are unsaved; before, it is what the last look at the scene's history found.
func _scene_unsaved(path: String) -> bool:
	if EditorInterface.has_method("get_unsaved_scenes"):
		return path in EditorInterface.call("get_unsaved_scenes")
	return _was.get(path, false)


func _on_scene_changed(root: Node) -> void:
	if root and not root.scene_file_path.is_empty() and not _clean.has(root.scene_file_path):
		_clean[root.scene_file_path] = _version_of(root)


func _on_scene_saved(path: String) -> void:
	var root := EditorInterface.get_edited_scene_root()
	if root and root.scene_file_path == path:
		_clean[path] = _version_of(root)
	else:
		_clean.erase(path)
	_was[path] = false
	saved.emit(path)


func _on_scene_closed(path: String) -> void:
	_clean.erase(path)
	_was.erase(path)


func _on_resource_saved(res: Resource) -> void:
	if _is_file(res.resource_path):
		_edited.erase(res.resource_path)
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
		var unsaved: bool = _version_of(root) != _clean.get(path, 1)
		var was: bool = _was.get(path, false)
		_was[path] = unsaved
		if unsaved and not was:
			first_edit.emit(path)
	var version := plugin.get_undo_redo().get_history_undo_redo(0).get_version()
	if version != _global_version:
		_global_version = version
		for res in _edited_resources():
			_mark(res.resource_path)


## External resources shown in the inspector: the object itself, or (from 4.6, which can tell) one of its properties.
func _edited_resources() -> Array:
	var found := []
	var object := EditorInterface.get_inspector().get_edited_object()
	if object is Resource and _is_file(object.resource_path):
		found.append(object)
	elif object and EditorInterface.has_method("is_object_edited"):
		for property in object.get_property_list():
			var value = object.get(property.name) if property.type == TYPE_OBJECT else null
			if value is Resource and _is_file(value.resource_path) and EditorInterface.call("is_object_edited", value):
				found.append(value)
	return found


func _mark(path: String) -> void:
	if not _edited.has(path):
		_edited[path] = true
		first_edit.emit(path)


func _on_script_tab(_script: Script) -> void:
	var editor := EditorInterface.get_script_editor().get_current_editor()
	var code := editor.get_base_editor() as CodeEdit if editor else null
	if code and not _hooked.has(code.get_instance_id()):
		_hooked[code.get_instance_id()] = true
		code.text_changed.connect(_on_code_changed.bind(code))


func _on_code_changed(code: CodeEdit) -> void:
	var script := EditorInterface.get_script_editor().get_current_script()
	if script and _is_file(script.resource_path) and code.get_version() != code.get_saved_version():
		_mark(script.resource_path)

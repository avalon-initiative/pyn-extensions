@tool
extends RefCounted
## Keeps exclusive files that the user does not hold from being written, and asks at the first edit instead.

const PynClient := preload("pyn_client.gd")
const LockService := preload("lock_service.gd")
const Rules := preload("guard_rules.gd")
const Dialogs := preload("dialogs.gd")
const HeldSaver := preload("held_saver.gd")

var plugin: EditorPlugin
var service: LockService
var _saver: HeldSaver
var _seen := {}
## res:// path -> Callable that undoes the user's last edit, for files edited since they were saved.
var _edited := {}
var _asked := {}
var _told := {}
var _held := {}
var _fresh := {}
var _hooked := {}
var _check_queued := false
var _review_queued := false
var _open_dialog := false
var _dialog: AcceptDialog
var _queue := []


func _init(editor_plugin: EditorPlugin, lock_service: LockService) -> void:
	plugin = editor_plugin
	service = lock_service


func attach() -> void:
	_saver = HeldSaver.new()
	_saver.guard = self
	_ensure_saver()
	EditorInterface.get_resource_filesystem().script_classes_updated.connect(_ensure_saver_later)
	plugin.get_undo_redo().history_changed.connect(_on_history)
	plugin.scene_changed.connect(_on_scene_changed)
	plugin.scene_saved.connect(_on_scene_saved)
	plugin.scene_closed.connect(_forget)
	plugin.resource_saved.connect(_on_resource_saved)
	service.changed.connect(_on_state_changed)
	var scripts := EditorInterface.get_script_editor()
	scripts.editor_script_changed.connect(_on_script_tab)
	_on_script_tab(null)
	_on_scene_changed(EditorInterface.get_edited_scene_root())
	_seen[0] = plugin.get_undo_redo().get_history_undo_redo(0).get_version()
	plugin.get_tree().create_timer(1.5).timeout.connect(_offer_copies)


func detach() -> void:
	if _saver:
		EditorInterface.get_resource_filesystem().script_classes_updated.disconnect(_ensure_saver_later)
		if _saver_registered():
			ResourceSaver.remove_resource_format_saver(_saver)
		_saver.guard = null
		_saver = null
	_disconnect(plugin.get_undo_redo().history_changed, _on_history)
	_disconnect(plugin.scene_changed, _on_scene_changed)
	_disconnect(plugin.scene_saved, _on_scene_saved)
	_disconnect(plugin.scene_closed, _forget)
	_disconnect(plugin.resource_saved, _on_resource_saved)
	_disconnect(service.changed, _on_state_changed)
	_disconnect(EditorInterface.get_script_editor().editor_script_changed, _on_script_tab)
	_queue.clear()
	if is_instance_valid(_dialog):
		_dialog.hide()
		_dialog.queue_free()


func _disconnect(signal_: Signal, method: Callable) -> void:
	if signal_.is_connected(method):
		signal_.disconnect(method)


# --- The saver's side

## Godot drops every script-based saver after a script class update; the saver answers the probe while it is registered.
func _saver_registered() -> bool:
	_saver.probed = false
	ResourceSaver.get_recognized_extensions(PackedScene.new())
	return _saver.probed


func _ensure_saver() -> void:
	if _saver and not _saver_registered():
		ResourceSaver.add_resource_format_saver(_saver, true)


func _ensure_saver_later() -> void:
	_ensure_saver.call_deferred()


func extensions_for(res: Resource) -> PackedStringArray:
	return Rules.extensions_for(res)


func should_hold(path: String) -> bool:
	if not path.begins_with("res://") or Rules.is_copy(path) or not service.states.has(path):
		return false
	return _verdict(path) != Rules.Verdict.OPEN


## Keeps a copy of what Godot meant to write and reports success, so nothing reaches the console.
func hold(res: Resource, path: String) -> Error:
	var copy := Rules.copy_path(path)
	DirAccess.make_dir_recursive_absolute(copy.get_base_dir())
	if ResourceSaver.save(res, copy, 0) != OK:
		service.notify.call("pyn could not keep a copy of %s." % Rules.shown(path))
	_held[path] = res
	_fresh[path] = true
	if not _review_queued:
		_review_queued = true
		_review()
	return OK


func _verdict(path: String) -> int:
	return Rules.verdict(service.known, service.states.get(path, {}), Rules.disk_of(path), service.exclusive_read_only)


# --- After a held save

func _review() -> void:
	# Past the save that is still running, and outside the message queue, where the editor refuses progress dialogs
	await _next_frame()
	_review_queued = false
	var paths := _held.keys().filter(func(path): return _fresh.has(path))
	_fresh.clear()
	_mark_unsaved(paths)
	var free := []
	var taken := []
	for path in paths:
		match _verdict(path):
			Rules.Verdict.FREE:
				free.append(path)
			Rules.Verdict.TAKEN:
				taken.append(path)
			_:
				_write_held(path)
	if free.is_empty() and taken.is_empty():
		return
	var news := false
	for path in free + taken:
		var sig := Rules.signature(service.states.get(path, {}))
		news = news or _told.get(path) != sig
		_told[path] = sig
	var text := Rules.held_text(free, taken, service.states)
	if not news:
		_toast(Rules.held_toast(free + taken))
	elif free.is_empty():
		_ask("pyn: not saved", text, ["OK"], 0, func(_i): pass)
	else:
		_ask("pyn: not saved", text, ["Lock and Save", "Not Now"], 1, func(index):
			if index == 0:
				service.lock_files(free, _after_lock))


func _after_lock(locked: Array) -> void:
	await _next_frame()
	for path in locked:
		_write_held(path)


func _write_held(path: String) -> void:
	var res: Resource = _held.get(path)
	_held.erase(path)
	if Rules.is_scene(path) and path in EditorInterface.get_open_scenes():
		_show_scene(path)
		EditorInterface.save_scene()
	elif res and ResourceSaver.save(res, path) == OK:
		EditorInterface.get_resource_filesystem().update_file(path)
		_saved(path)


func _next_frame() -> void:
	await Engine.get_main_loop().process_frame


## Godot thinks a held save worked: put the unsaved mark back.
func _mark_unsaved(paths: Array) -> void:
	var current := EditorInterface.get_edited_scene_root()
	var back := current.scene_file_path if current else ""
	var open := EditorInterface.get_open_scenes()
	for path in paths:
		if Rules.is_scene(path) and path in open:
			_show_scene(path)
			EditorInterface.mark_scene_as_unsaved()
		elif _held.get(path) and EditorInterface.has_method("set_object_edited"):
			EditorInterface.call("set_object_edited", _held[path], true)
	if not back.is_empty() and back in open:
		_show_scene(back)


## Switches to the tab of an open scene.
func _show_scene(path: String) -> void:
	var current := EditorInterface.get_edited_scene_root()
	if not current or current.scene_file_path != path:
		EditorInterface.open_scene_from_path(path)


func _on_scene_saved(path: String) -> void:
	if not _fresh.has(path):
		_saved(path)


func _on_resource_saved(res: Resource) -> void:
	if not _fresh.has(res.resource_path):
		_saved(res.resource_path)


## A real save of the file: its copy and its unsaved mark are done with.
func _saved(path: String) -> void:
	_edited.erase(path)
	_held.erase(path)
	_told.erase(path)
	var copy := Rules.copy_path(path)
	if FileAccess.file_exists(copy):
		DirAccess.remove_absolute(copy)


func _forget(path: String) -> void:
	_edited.erase(path)


# --- The first edit

func _on_history() -> void:
	if not _check_queued:
		_check_queued = true
		_check_history.call_deferred()


func _on_scene_changed(root: Node) -> void:
	if root:
		var seen := _version_of_scene(root)
		if not _seen.has(seen[0]):
			_seen[seen[0]] = seen[1]


func _version_of_scene(root: Node) -> Array:
	var manager := plugin.get_undo_redo()
	var id := manager.get_object_history_id(root)
	return [id, manager.get_history_undo_redo(id).get_version()]


func _check_history() -> void:
	_check_queued = false
	var manager := plugin.get_undo_redo()
	var root := EditorInterface.get_edited_scene_root()
	if root and not root.scene_file_path.is_empty():
		var seen := _version_of_scene(root)
		# A history that was never seen starts at version 1
		var moved: bool = _seen.get(seen[0], 1) != seen[1]
		_seen[seen[0]] = seen[1]
		var unsaved: Array = EditorInterface.call("get_unsaved_scenes") if EditorInterface.has_method("get_unsaved_scenes") else [root.scene_file_path]
		if moved and root.scene_file_path in unsaved:
			_first_edit(root.scene_file_path, _undo_key)
	var version := manager.get_history_undo_redo(0).get_version()
	var global_moved: bool = _seen.has(0) and _seen[0] != version
	_seen[0] = version
	if global_moved:
		var edited := EditorInterface.get_inspector().get_edited_object()
		if edited is Resource and edited.resource_path.begins_with("res://") and not "::" in edited.resource_path:
			_first_edit(edited.resource_path, _undo_key)


func _on_script_tab(_script: Script) -> void:
	var editor := EditorInterface.get_script_editor().get_current_editor()
	var code := editor.get_base_editor() as CodeEdit if editor else null
	if code and not _hooked.has(code.get_instance_id()):
		_hooked[code.get_instance_id()] = true
		code.text_changed.connect(_on_code_changed.bind(code))


func _on_code_changed(code: CodeEdit) -> void:
	var script := EditorInterface.get_script_editor().get_current_script()
	if script == null or code.get_version() == code.get_saved_version():
		return
	var path := script.resource_path
	if path.begins_with("res://") and not "::" in path:
		_first_edit(path, code.undo)


func _first_edit(path: String, undo: Callable) -> void:
	_edited[path] = undo
	_prompt(path)


func _on_state_changed(paths: Array) -> void:
	for path in paths:
		if _edited.has(path):
			_prompt(path)


func _prompt(path: String) -> void:
	var verdict := _verdict(path)
	if verdict == Rules.Verdict.OPEN:
		return
	var info: Dictionary = service.states[path]
	var sig := Rules.signature(info)
	if _asked.get(path) == sig:
		return
	_asked[path] = sig
	var text := Rules.edit_text(path, verdict, info)
	if verdict == Rules.Verdict.FREE:
		_ask("pyn: exclusive file", text, ["Lock and Keep Editing", "Undo My Change", "Not Now"], 2, func(index):
			if index == 0:
				service.lock_files([path])
			elif index == 1:
				_undo(path))
	else:
		_ask("pyn: held by someone else", text, ["Undo My Change", "Keep Looking"], 1, func(index):
			if index == 0:
				_undo(path))


func _undo(path: String) -> void:
	var undo: Callable = _edited.get(path, Callable())
	if undo.is_valid():
		undo.call_deferred()


## Goes through the editor's own undo, which keeps its history in step.
func _undo_key() -> void:
	for pressed in [true, false]:
		var event := InputEventKey.new()
		event.keycode = KEY_Z
		event.physical_keycode = KEY_Z
		event.command_or_control_autoremap = true
		event.pressed = pressed
		Input.parse_input_event(event)


# --- Unlocking and what is left over

func is_unsaved(path: String) -> bool:
	if _edited.has(path):
		return true
	return EditorInterface.has_method("get_unsaved_scenes") and path in EditorInterface.call("get_unsaved_scenes")


## Unlocks after asking, when a file has changes that could then not be saved.
func unlock(paths: Array) -> void:
	var unsaved := paths.filter(is_unsaved)
	if unsaved.is_empty():
		service.unlock_files(paths)
		return
	_ask("pyn: unlock", Rules.unlock_text(unsaved), ["Keep Lock", "Unlock"], 0, func(index):
		if index == 1:
			service.unlock_files(paths))


func _offer_copies() -> void:
	var copies := Rules.list_copies()
	if copies.is_empty() or not _saver:
		return
	_ask("pyn: unsaved work", Rules.copies_text(copies), ["Open Copies", "Delete Copies", "Later"], 2, func(index):
		if index == 0:
			for copy in copies:
				_open_copy(copy)
		elif index == 1:
			_ask("pyn: delete copies", "Delete these copies for good?", ["Keep", "Delete"], 0, func(sure):
				if sure == 1:
					for copy in copies:
						DirAccess.remove_absolute(copy)))


func _open_copy(copy: String) -> void:
	if Rules.is_scene(copy):
		EditorInterface.open_scene_from_path(copy)
	elif copy.get_extension() in ["gd", "cs"]:
		EditorInterface.edit_script(load(copy))
	else:
		EditorInterface.edit_resource(load(copy))


# --- Dialogs and toasts, one at a time

func _ask(title: String, text: String, buttons: Array, safe: int, answer: Callable) -> void:
	_queue.append([title, text, PackedStringArray(buttons), safe, answer])
	_next_dialog()


func _next_dialog() -> void:
	if _open_dialog or _queue.is_empty():
		return
	_open_dialog = true
	var next: Array = _queue.pop_front()
	_dialog = Dialogs.ask(next[0], next[1], next[2], next[3], func(index):
		_open_dialog = false
		next[4].call(index)
		_next_dialog.call_deferred())


func _toast(text: String) -> void:
	EditorInterface.get_editor_toaster().push_toast(text, EditorToaster.SEVERITY_WARNING)

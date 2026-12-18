@tool
extends RefCounted
## Toasts at the first edit and at the save of an exclusive file the user does not hold: once per file and holder.

const Rules := preload("rules.gd")
const LockService := preload("lock_service.gd")
const EditWatch := preload("edit_watch.gd")

var service: LockService
var watch: EditWatch
var _told := {}


func _init(lock_service: LockService, edit_watch: EditWatch) -> void:
	service = lock_service
	watch = edit_watch
	watch.first_edit.connect(_on_edit)
	watch.saved.connect(_on_saved)
	service.changed.connect(_on_state)


func _on_edit(path: String) -> void:
	_say("edit", path, Rules.edit_text)


func _on_saved(path: String) -> void:
	_say("save", path, Rules.save_text)


## A file that is still being edited is told about again when its holder changes; one you can edit forgets.
func _on_state(paths: Array) -> void:
	for path in paths:
		if not Rules.warns(service.states.get(path, {})):
			_told.erase("edit|" + path)
			_told.erase("save|" + path)
		elif watch.level_of(path) == Rules.Level.UNSAVED:
			_say("edit", path, Rules.edit_text)


func _say(kind: String, path: String, text: Callable) -> void:
	var info: Dictionary = service.states.get(path, {})
	var key := kind + "|" + path
	if not service.known or not Rules.warns(info) or _told.get(key) == Rules.signature(info):
		return
	_told[key] = Rules.signature(info)
	EditorInterface.get_editor_toaster().push_toast(text.call(path, info), EditorToaster.SEVERITY_WARNING)

@tool
extends EditorContextMenuPlugin
## Lock and Unlock in the FileSystem dock's right-click menu.

const PynClient := preload("pyn_client.gd")
const LockService := preload("lock_service.gd")
const EditWatch := preload("edit_watch.gd")
const Rules := preload("rules.gd")

var service: LockService
var watch: EditWatch
var _question := ConfirmationDialog.new()
var _unlocking := []


func _init(lock_service: LockService, edit_watch: EditWatch) -> void:
	service = lock_service
	watch = edit_watch
	_question.title = "pyn: unlock"
	_question.ok_button_text = "Unlock"
	_question.cancel_button_text = "Keep Lock"
	_question.dialog_autowrap = true
	_question.exclusive = false
	_question.confirmed.connect(_confirmed)
	EditorInterface.get_base_control().add_child(_question)


func close() -> void:
	_question.queue_free()


func _popup_menu(paths: PackedStringArray) -> void:
	var choices := PynClient.menu_choices(paths, service.states)
	if not choices.lock.is_empty():
		add_context_menu_item(_label("Lock", choices.lock), _lock.bind(choices.lock))
	if not choices.unlock.is_empty():
		add_context_menu_item(_label("Unlock", choices.unlock), _unlock.bind(choices.unlock))
	if not choices.taken.is_empty():
		add_context_menu_item(_taken_label(choices.taken), _show_holders.bind(choices.taken))


func _label(verb: String, paths: Array) -> String:
	return "pyn: %s" % verb if paths.size() == 1 else "pyn: %s %d files" % [verb, paths.size()]


func _taken_label(paths: Array) -> String:
	var owners := {}
	for path in paths:
		owners[service.states[path].owner] = true
	if owners.size() == 1:
		var owner: String = owners.keys()[0]
		return "pyn: locked by %s" % (owner if not owner.is_empty() else "someone")
	return "pyn: %d files locked by others" % paths.size()


func _show_holders(_selected: PackedStringArray, paths: Array) -> void:
	for path in paths:
		service.notify.call(PynClient.holder_text(path, service.states[path]))


func _lock(_selected: PackedStringArray, paths: Array) -> void:
	service.lock_files(paths)


## Asks first when a file has unsaved changes, which could not be pushed once the lock is gone.
func _unlock(_selected: PackedStringArray, paths: Array) -> void:
	var unsaved := paths.filter(watch.is_unsaved)
	if unsaved.is_empty():
		service.unlock_files(paths)
		return
	_unlocking = paths
	_question.dialog_text = Rules.unlock_text(unsaved)
	_question.popup_centered(Vector2i(460, 0))
	_question.get_cancel_button().grab_focus()


func _confirmed() -> void:
	service.unlock_files(_unlocking)

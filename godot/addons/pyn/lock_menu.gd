@tool
extends EditorContextMenuPlugin
## Lock and Unlock in the FileSystem dock's right-click menu.

const PynClient := preload("pyn_client.gd")
const LockService := preload("lock_service.gd")

var service: LockService
## Called with the paths to unlock; may ask first.
var unlock_with: Callable


func _init(lock_service: LockService) -> void:
	service = lock_service
	unlock_with = lock_service.unlock_files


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


func _unlock(_selected: PackedStringArray, paths: Array) -> void:
	unlock_with.call(paths)

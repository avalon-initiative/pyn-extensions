@tool
extends RefCounted
## One small question at a time, in a window that is not exclusive. The default button is the safe one; Escape picks it too.

var _queue := []
var _open := false
var _closed := false
var _dialog: AcceptDialog


## Calls `answer` with the index of the button pressed. The window opens after the current frame, never inside a save.
func ask(title: String, text: String, buttons: Array, safe: int, answer: Callable) -> void:
	_queue.append([title, text, buttons, safe, answer])
	_next.call_deferred()


func close() -> void:
	_closed = true
	_queue.clear()
	if is_instance_valid(_dialog):
		_dialog.queue_free()


func _next() -> void:
	if _closed or _open or _queue.is_empty():
		return
	_open = true
	await Engine.get_main_loop().process_frame
	if _closed:
		return
	var item: Array = _queue.pop_front()
	_dialog = AcceptDialog.new()
	_dialog.title = item[0]
	_dialog.dialog_text = item[1]
	_dialog.dialog_autowrap = true
	_dialog.get_ok_button().hide()
	_dialog.exclusive = false
	var focus: Button
	var done := [false]
	var finish := func(index: int) -> void:
		if done[0]:
			return
		done[0] = true
		_dialog.hide()
		_dialog.queue_free()
		_open = false
		item[4].call(index)
		_next.call_deferred()
	for index in item[2].size():
		var button := _dialog.add_button(item[2][index], false, str(index))
		button.pressed.connect(finish.bind(index))
		if index == item[3]:
			focus = button
	_dialog.canceled.connect(finish.bind(item[3]))
	_dialog.close_requested.connect(finish.bind(item[3]))
	EditorInterface.get_base_control().add_child(_dialog)
	_dialog.popup_centered(Vector2i(460, 0))
	focus.grab_focus()

@tool
extends RefCounted
## One small question with a few buttons. The default button is the safe one; Escape picks it too.


## Calls `answer` with the index of the button pressed, or `safe` on Escape. Returns the dialog.
static func ask(title: String, text: String, buttons: PackedStringArray, safe: int, answer: Callable) -> AcceptDialog:
	var dialog := AcceptDialog.new()
	dialog.title = title
	dialog.dialog_text = text
	dialog.dialog_autowrap = true
	dialog.get_ok_button().hide()
	dialog.exclusive = true
	var focus: Button
	var done := [false]
	var finish := func(index: int) -> void:
		if done[0]:
			return
		done[0] = true
		dialog.hide()
		dialog.queue_free()
		answer.call(index)
	for index in buttons.size():
		var button := dialog.add_button(buttons[index], false, str(index))
		button.pressed.connect(finish.bind(index))
		if index == safe:
			focus = button
	dialog.canceled.connect(finish.bind(safe))
	dialog.close_requested.connect(finish.bind(safe))
	EditorInterface.get_base_control().add_child(dialog)
	dialog.popup_centered(Vector2i(460, 0))
	focus.grab_focus()
	return dialog

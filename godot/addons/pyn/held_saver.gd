@tool
extends ResourceFormatSaver
## Registered in front of Godot's savers. It takes only the paths the guard holds and writes nothing for them.

var guard
## Set when Godot asks which extensions this saver takes, so the guard can tell whether it is registered.
var probed := false


func _recognize(_res: Resource) -> bool:
	return true


func _get_recognized_extensions(res: Resource) -> PackedStringArray:
	probed = true
	return guard.extensions_for(res) if guard else PackedStringArray()


func _recognize_path(_res: Resource, path: String) -> bool:
	return guard != null and guard.should_hold(path)


func _save(res: Resource, path: String, _flags: int) -> Error:
	return guard.hold(res, path) if guard else ERR_UNAVAILABLE

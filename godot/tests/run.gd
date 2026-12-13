extends SceneTree
## Unit tests; needs no server. Run with `make check-godot`.

const PynClient := preload("res://addons/pyn/pyn_client.gd")

var failures := 0


func expect(condition: bool, label: String) -> void:
	print(("ok   " if condition else "FAIL ") + label)
	if not condition:
		failures += 1


func example(name: String) -> String:
	var path := ProjectSettings.globalize_path("res://").path_join("../shared/schemas/examples/" + name)
	return FileAccess.get_file_as_string(path)


func _init() -> void:
	var locks := PynClient.parse(0, example("locks.two.json"))
	expect(locks.ok and locks.data.locks.size() == 2, "reads a lock list")
	var held := PynClient.parse(128, example("error.lock-held.json"))
	expect(not held.ok and held.code == "lock_held", "reads an error document")
	expect(PynClient.parse(129, "").code == "not_pyn", "treats a usage error as not a pyn workspace")
	expect(PynClient.parse(0, "not json").code == "error", "survives unreadable output")
	expect(PynClient.parse(0, '{"version": 2}').code == "old_addon", "refuses a newer document version")

	expect(PynClient.at_least("0.4.3", "0.4.3"), "accepts the minimum version")
	expect(PynClient.at_least("0.10.0", "0.4.3"), "compares version parts as numbers")
	expect(not PynClient.at_least("0.4.2", "0.4.3"), "refuses an older version")

	expect(PynClient.to_res_path("art/a.png", "") == "res://art/a.png", "maps a path at the root")
	expect(PynClient.to_res_path("game/art/a.png", "game/") == "res://art/a.png", "maps a path in a subfolder")
	expect(PynClient.to_res_path("tools/a.png", "game/") == "", "drops a path outside the project")

	expect(PynClient.new("no-such-pyn").check().code == "no_cli", "reports a missing CLI")
	quit(1 if failures else 0)

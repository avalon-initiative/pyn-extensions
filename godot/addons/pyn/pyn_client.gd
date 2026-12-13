@tool
extends RefCounted
## Runs the pyn CLI and reads its JSON. Calls block, so the editor runs them on a thread.

const MINIMUM := "0.4.3"
const DOCUMENT_VERSION := 1

var cli: String


func _init(cli_path := "pyn") -> void:
	cli = cli_path


## Version and workspace checks. Nothing else may run until this succeeds.
func check() -> Dictionary:
	var output: Array = []
	if OS.execute(cli, ["--version"], output) != 0:
		return failure("no_cli", "Cannot run '%s'. Install the pyn CLI or set its path in the editor settings." % cli)
	var version: String = output[0].strip_edges().trim_prefix("pyn ")
	if not at_least(version, MINIMUM):
		return failure("old_cli", "pyn %s is too old; this add-on needs %s or later." % [version, MINIMUM])
	# In a git repository the CLI would act on git; status --json is refused there
	return run(["status"])


func locks() -> Dictionary:
	return run(["locks"])


func run(args: Array) -> Dictionary:
	var output: Array = []
	var exit_code := OS.execute(cli, args + ["--json"], output)
	return parse(exit_code, "" if output.is_empty() else output[0])


static func failure(code: String, message: String) -> Dictionary:
	return {"ok": false, "code": code, "message": message}


static func parse(exit_code: int, stdout: String) -> Dictionary:
	if exit_code == 129:
		return failure("not_pyn", "This project is not in a pyn workspace, or the pyn CLI is too old.")
	var json := JSON.new()
	if json.parse(stdout) != OK or not json.data is Dictionary:
		return failure("error", "pyn gave no readable answer (exit %d)." % exit_code)
	var data: Dictionary = json.data
	if int(data.get("version", 0)) > DOCUMENT_VERSION:
		return failure("old_addon", "This add-on is too old for the installed pyn CLI.")
	if data.has("error"):
		return failure(data.error.code, data.error.message)
	if exit_code != 0:
		return failure("error", "pyn failed (exit %d)." % exit_code)
	return {"ok": true, "data": data}


static func at_least(version: String, minimum: String) -> bool:
	var have := version.get_slice("-", 0).split(".")
	var need := minimum.split(".")
	for i in need.size():
		var part := int(have[i]) if i < have.size() else 0
		if part != int(need[i]):
			return part > int(need[i])
	return true


## The project folder's path below the workspace root ("" at the root), ending in "/" otherwise.
static func project_prefix(project_dir: String) -> String:
	var folder := project_dir.trim_suffix("/")
	var below := ""
	while not DirAccess.dir_exists_absolute(folder.path_join(".pyn")):
		var parent := folder.get_base_dir()
		if parent == folder:
			return ""
		below = folder.get_file() + "/" + below
		folder = parent
	return below


## A repository path as a res:// path, or "" for a file outside the project.
static func to_res_path(repo_path: String, prefix: String) -> String:
	if not repo_path.begins_with(prefix):
		return ""
	return "res://" + repo_path.trim_prefix(prefix)

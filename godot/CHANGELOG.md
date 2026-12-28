# Changelog

## 0.1.1

Update before your server moves to pyn 0.4.8.

- Ready for servers that give shared files no revision numbers: locking is not refused or misreported because of it.

## 0.1.0

First release. PYN for Godot shows who holds which exclusive file and warns you before you work on one you do not hold, so
art, scenes and audio that cannot be merged stay with one person at a time.

- A **Locks** dock lists every lock in the repository, who holds it and when it ends, and updates live.
- A bar in the 2D and 3D editor says when the open scene is exclusive and not yours, with a **Lock** button when nobody holds it.
- Notifications at the first edit and at the save of an exclusive scene, resource or script you do not hold.
- **pyn: Lock** and **pyn: Unlock** in the FileSystem dock's right-click menu, for one file or a selection.
- A file the server has a newer version of is not locked; the message says how to update it first.
- The add-on never saves, reloads or closes anything in the editor, and locking never changes a file's content.
- Needs Godot 4.6 or later and the pyn CLI 0.4.3 or later. Tested on Godot 4.6 and 4.8.

# Choosing a memory's scope

Each scope field takes one value. Set a field only when the fact holds only
for that value; leave it out when the fact holds everywhere.

| Field | Set it when |
| --- | --- |
| `agent` | Only that role needs the fact. |
| `repository` | The fact holds only in that repository. |
| `runtime` | Only Claude or only Codex hits it. |
| `os` | Only one operating system hits it. A fact that holds on two leaves `os` out. |
| `session` | Only headless or only interactive sessions hit it. |

Before saving, search for a memory that already holds the fact and replace it
instead: read it with `get_doc`, then pass its id and `version` to
`save_memory` with the full title, description, text and scope.

Never save machine-bound facts such as a local path, a hostname or one
person's setup, and never save secrets or personal data.

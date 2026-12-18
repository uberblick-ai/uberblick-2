---
name: uberblick-memories
description: >-
  Look up, rely on and save shared agent memories in an Uberblick workspace,
  so every machine and runtime reads the same facts. Use before starting work
  in a project connected to Uberblick, when you look for something an earlier
  run learned, or when something cost real effort and the next run would hit
  it again.
---

# Uberblick memories

Agent memory lives in the Uberblick workspace, not in a runtime's local memory.
Each memory is its own document of kind `memory`.

## Before you start

1. Call `get_memories` with every scope you know: `repository` (`owner/name`),
   `runtime` (`claude` or `codex`), `os` (`linux`, `macos` or `windows`),
   `session` (`headless` or `interactive`) and your `agent` name, if you run
   as a named role. An omitted field also returns memories written for other
   values, so check that each one you rely on holds for you.
2. Read with `get_doc` the memories whose descriptions bear on your task.

A `new` or `changed-since-review` memory is a hint to verify before relying on
it. A `reviewed` or `due` memory is text a person accepted.

## When a memory holds

Confirm it with `save_memory`, passing `confirm: true`, its `uuid`, the
`version` you read and your `source`. Leave out the content and scope fields.

## When to save one

Save a memory when something cost you real effort and a fresh run on another
task would hit it again: a command failed before another worked, a tool or
permission refused you, or finding a rule took several attempts. Facts you
read once, and anything only this task needs, are not memories.

Choose the scope fields with [references/scopes.md](references/scopes.md).

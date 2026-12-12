# Neovim config

## Per-machine language tools

Everything below is off by default. Copy this template to `lua/config/local.lua` under `stdpath("config")`, set the groups you want to `true`, and restart Neovim. The file is ignored by Git.

```lua
return {
    lua = false,
    python = false,
    rust = false,
    yaml = false,
    json = false,
    web = false,
    jinja = false,
    qml = false,
    dbt = false,
}
```

| Group | Tools controlled |
| --- | --- |
| `lua` | `lua_ls`, LazyDev, StyLua integration |
| `python` | `ty`, Ruff, Iron, Databricks, Python Neotest adapter and run/cell mappings |
| `rust` | `rust-analyzer` (started by rustaceanvim), Rust Neotest adapter |
| `yaml`, `json` | YAML or JSON language server |
| `web` | HTML and Tailwind language servers, tag completion/renaming |
| `jinja` | Jinja language server for `jinja` and `htmldjango` buffers |
| `qml` | `qmlls` (system Qt on Linux when found, otherwise Mason) |
| `dbt` | Ferrodata when the executable is on PATH |

Turning a group off does not uninstall existing tools. Use `:Mason` to remove unwanted server binaries. Shared editor features such as Tree-sitter parsing and highlighting remain available.

## dbt SQL

Neovim checks parent directories of each `.sql` file for `dbt_project.yml` or `dbt_project.yaml`, up to and including the nearest Git root. Files in a dbt project use the `sql.dbt` filetype for Jinja highlighting and folds while keeping SQL editor settings. Other SQL uses the native SQL parser. This detection works even when the optional Ferrodata server (`dbt = true`) is off.

## Formatting

`<leader>ft` and format-on-save use the same formatter selection: StyLua for Lua, Ruff (import sorting, then formatting) for Python, or an attached formatting-capable LSP when no configured formatter is available. Save-time formatting has a one-second timeout; manual formatting runs asynchronously.

With `lua = true`, interactive startup asks Mason to install StyLua if it isn't already available. For headless provisioning, use `:MasonInstall stylua` explicitly.

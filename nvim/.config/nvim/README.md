# Neovim config

## Per-machine language tools

Create `lua/config/local.lua` under `stdpath("config")`. The file is ignored by Git; only list settings you want to override. Restart Neovim after changing it.

```lua
return {
    rust = false,
    qml = false,
    jinja = true,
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

Everything except `jinja` is enabled by default. Disabling a group stops configuring it for startup or automatic installation; it does not uninstall existing tools. Use `:Mason` to remove unwanted server binaries. Shared editor features such as Tree-sitter parsing and highlighting remain available.

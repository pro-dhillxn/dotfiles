# Neovim config

## Prerequisites

- **Core:** Neovim 0.12+, Git, `tar`, `curl`, a C compiler, and `tree-sitter` CLI 0.26.1+ on `PATH`. Install the Tree-sitter CLI through your system package manager. Plugins and parsers install on startup; run `:TSUpdate` if parser versions get out of sync.
- **Optional:** `rg` for Telescope live grep, `make` for Telescope's native sorter, and an authenticated `gh` for Octo. Telescope works without the native sorter.
- **Language tools:** Mason installs servers for opted-in groups. Some Mason packages need runtimes such as Node.js/npm or Python; see `:checkhealth mason`. For Python, install `ipython` for Iron and `pytest` in your project environment if you use pytest. For Rust, install a Rust toolchain with Cargo and Clippy. For dbt LSP integration, install `ferrodata` separately.

## Platform and clipboard

- **Native Windows:** `init.lua` expects Git Bash at `C:\Program Files\Git\bin\bash.exe`, adds the standard Node.js directory and `%USERPROFILE%\apps\bin` to `PATH`, and sets `CC=gcc` for parser builds. Put MinGW `gcc` on `PATH`.
- **WSL:** the clipboard uses `win32yank.exe`; make it available on the WSL `PATH`.
- **SSH, tmux, or Herdr outside WSL:** copied text is sent over OSC 52. If a Wayland clipboard is available (`WAYLAND_DISPLAY`, `wl-copy`, and `wl-paste`), copying also updates it and pasting reads from it. Otherwise pasting depends on the terminal or multiplexer answering OSC 52 queries. To suppress OSC 52 writes, set `vim.g.omarchy_remote_clipboard_osc52 = false`.
- **Other local sessions:** Neovim selects the clipboard provider. Run `:checkhealth vim.provider` if clipboard tools are missing.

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

## Regression tests

Run `bash tests/run.sh` to check split-preserving buffer deletion and Python cell highlights. The runner uses temporary files and loads only the relevant config modules. It doesn't read `local.lua`, start language servers, or install anything.

The Mini and Iron plugins and the Python Tree-sitter parser must already be installed. If Iron is missing, start Neovim once with `python = true`; if the parser is missing, run `:TSInstall python`.

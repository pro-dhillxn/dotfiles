# Neovim config

## Prerequisites

- **Core:** Neovim 0.12+, Git, `tar`, `curl`, a C compiler, and `tree-sitter` CLI 0.26.1+ on `PATH`. Install the Tree-sitter CLI through your system package manager. Plugins and parsers install on startup; run `:TSUpdate` if parser versions get out of sync.
- **Optional:** `rg` for Telescope live grep, `make` for Telescope's native sorter, and an authenticated `gh` for Octo. Telescope works without the native sorter.
- **Language tools:** Mason installs servers for opted-in groups. Some Mason packages need runtimes such as Node.js/npm or Python; see `:checkhealth mason`. If you use pytest, install `pytest` in your project's Python environment. For Rust, install a Rust toolchain with Cargo and Clippy. For dbt LSP integration, install `ferrodata` separately.

## Markdown previews

Markdown formatting works by default. To also preview images and Mermaid diagrams, set `markdown_images = true` in `lua/config/local.lua` and restart Neovim. This loads Snacks when opening Markdown. Use a Kitty graphics terminal such as Ghostty, enable `allow-passthrough` in tmux, and install ImageMagick. Linked images can trigger network requests. Run `:checkhealth snacks` after opening Markdown to troubleshoot.

For browser-free `mermaid` previews on Unix, install [Merman](https://github.com/Latias94/merman) with `cargo install --locked --root "$HOME/.local" merman-cli` and put `~/.local/bin` on `PATH`. If `mmdc` isn't already installed, Neovim uses `bin/mmdc` to run Merman. The wrapper uses Noto Sans when available under `/usr/share/fonts/noto` to skip font discovery. Ordinary images don't require Merman.

## Platform and clipboard

- **Native Windows:** `init.lua` expects Git Bash at `C:\Program Files\Git\bin\bash.exe`, adds the standard Node.js directory and `%USERPROFILE%\apps\bin` to `PATH`, and sets `CC=gcc` for parser builds. Put MinGW `gcc` on `PATH`.
- **WSL:** the clipboard uses `win32yank.exe`; make it available on the WSL `PATH`.
- **SSH, tmux, or Herdr outside WSL:** copied text is sent over OSC 52. If a Wayland clipboard is available (`WAYLAND_DISPLAY`, `wl-copy`, and `wl-paste`), copying also updates it and pasting reads from it. Otherwise pasting depends on the terminal or multiplexer answering OSC 52 queries. To suppress OSC 52 writes, set `vim.g.omarchy_remote_clipboard_osc52 = false`.
- **Other local sessions:** Neovim selects the clipboard provider. Run `:checkhealth vim.provider` if clipboard tools are missing.

## Per-machine tools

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
    markdown_images = false,
}
```

| Group | Tools controlled |
| --- | --- |
| `lua` | `lua_ls`, LazyDev, StyLua integration |
| `python` | `ty`, Ruff, Databricks, Python Neotest adapter and run/cell mappings |
| `rust` | `rust-analyzer` (started by rustaceanvim), Rust Neotest adapter |
| `yaml`, `json` | YAML or JSON language server |
| `web` | HTML and Tailwind language servers, tag completion/renaming |
| `jinja` | Jinja language server for `jinja` and `htmldjango` buffers |
| `qml` | `qmlls` (system Qt on Linux when found, otherwise Mason) |
| `dbt` | Ferrodata when the executable is on PATH |
| `markdown_images` | Inline images and [Mermaid previews](#markdown-previews) with Snacks |

Turning a group off never uninstalls anything automatically. To reclaim space, explicitly set the group to `false`, save `local.lua`, and run `:ToolsPrune`. Review the package names and estimated sizes, then choose **Uninstall** or **Cancel** (default). The command reads the saved profile each time. Missing settings, active LSP clients in this session, and packages being installed or removed are skipped.

Only Mason packages mapped to those groups are eligible, including StyLua and rust-analyzer. Mason cannot distinguish a manual `:MasonInstall` of a matching package from an automatic install. Packages outside all configured groups appear separately under **Not in any group**. They may be old dependencies or intentional manual installs. `:ToolsPrune` never removes them; review them in `:Mason` and use `:MasonUninstall <package>` if needed. Plugins, parsers, external binaries (including Merman), and project data are untouched.

## dbt SQL

Neovim checks parent directories of each `.sql` file for `dbt_project.yml` or `dbt_project.yaml`, up to and including the nearest Git root. Files in a dbt project use the `sql.dbt` filetype for Jinja highlighting and folds while keeping SQL editor settings. Other SQL uses the native SQL parser. This detection works even when the optional Ferrodata server (`dbt = true`) is off.

## Formatting

`<leader>ft` and format-on-save use the same formatter selection: StyLua for Lua, Ruff (import sorting, then formatting) for Python, or an attached formatting-capable LSP when no configured formatter is available. Save-time formatting has a one-second timeout; manual formatting runs asynchronously.

With `lua = true`, interactive startup asks Mason to install StyLua if it isn't already available. For headless provisioning, use `:MasonInstall stylua` explicitly.

## Regression tests

Run `bash tests/run.sh` to check split-preserving buffer deletion, Python cell highlights, and tool pruning. The runner uses temporary profiles and mocks Mason removal. It doesn't read your `local.lua`, start language servers, or install anything.

`mini.nvim` and the Python Tree-sitter parser must already be installed. If the parser is missing, run `:TSInstall python`.

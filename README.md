# dotfiles

Personal dotfiles, managed with [GNU Stow](https://www.gnu.org/software/stow/).

## Contents

| Package | What it configures |
|---|---|
| `bash` | Aliases, prompt (starship), fzf, yazi cd-on-exit, vi mode |
| `nvim` | Neovim (lazy.nvim): LSP, treesitter, telescope, neotest, git |
| `tmux` | C-Space prefix, hjkl panes, top status bar, OSC 52 clipboard |
| `starship` | Prompt format |
| `ghostty` | Terminal settings, Kanagawa Wave fallback and Quickshell theme integration |
| `broot` | Custom verbs (edit, zip, git_diff, backup), skins |
| `yazi` | Minimal: hidden files, dirs first |
| `pi` | [pi coding agent](https://pi.dev): plan/build stage agents, permission policy, extensions |

## Requirements

- `stow`
- For the full setup: `nvim`, `tmux`, `starship`, `fzf`, `eza`, `yazi`, `broot`, `lazygit`

### Desktop themes (optional)

On a Hyprland desktop, `stow hypr quickshell` separately from the bootstrap packages. With Quickshell running, use **Super+Esc → Appearance** or `qs ipc call theme set kanagawa`. List available IDs with `qs ipc call theme list`.

Quickshell writes generated overrides to `~/.config/quickshell-theme/` on startup and theme or mode changes. Ghostty's GTK app reloads via D-Bus if running; Hyprlock reads the colors the next time it locks. Edit palettes in `quickshell/.config/quickshell/themes/`, not the generated files. Ghostty uses its own matching terminal palettes to preserve ANSI colors.

### Night Light (optional)

Install `hyprsunset` (on Arch: `sudo pacman -S hyprsunset`), then use **Quick Settings → Display → Night Light**. The slider sets the color temperature for all displays (2700–6500 K, default 4500 K) without changing the desktop theme. It applies on release and can be set before turning Night Light on. Quickshell starts Hyprsunset only while the toggle is on and starts with Night Light off. Use this toggle instead of autostarting Hyprsunset, and leave Hyprsunset's scheduled profiles unset so they don't override the manual temperature.

## Install

```sh
git clone https://github.com/pro-dhillxn/dotfiles ~/.dotfiles
cd ~/.dotfiles
./bootstrap.sh
```

`bootstrap.sh` stows the packages listed above into `~` and appends a source line for `~/.config/bash/rc` to `~/.bashrc`.

Uninstall a single package with `stow -D <name>` (e.g. `stow -D tmux`).

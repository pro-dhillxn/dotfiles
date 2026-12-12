local iron = require("iron.core")
local view = require("iron.view")
local common = require("iron.fts.common")

iron.setup {
    config = {
        scratch_repl = true,
        repl_definition = {
            sh = {
                command = { "zsh" }
            },
            python = {
                command = { "ipython", "--no-autoindent" },
                format = common.bracketed_paste_python,
                block_dividers = { "# %%", "#%%" },
            }
        },
        repl_filetype = function(_, ft)
            return ft
        end,
        dap_integration = true,
        repl_open_cmd = view.split.vertical.rightbelow("%40"),
    },
    keymaps = {
        toggle_repl = "<space>rr",
        restart_repl = "<space>rR",
        send_motion = "<space>sc",
        visual_send = "<space>sc",
        send_file = "<space>sf",
        send_line = "<space>sl",
        send_paragraph = "<space>sp",
        send_until_cursor = "<space>su",
        send_mark = "<space>sm",
        send_code_block = "<space>sb",
        send_code_block_and_move = "<space>sn",
        mark_motion = "<space>mc",
        mark_visual = "<space>mc",
        remove_mark = "<space>md",
        cr = "<space>s<cr>",
        interrupt = "<space>s<space>",
        exit = "<space>sq",
        clear = "<space>cl",
    },
    highlight = {
        italic = true
    },
    ignore_blank_lines = true, -- ignore blank lines when sending visual select lines
}

-- iron also has a list of commands, see :h iron-commands for all available commands
vim.keymap.set('n', '<space>rf', '<cmd>IronFocus<cr>')
vim.keymap.set('n', '<space>rh', '<cmd>IronHide<cr>')

vim.api.nvim_create_autocmd("FileType", {
    pattern = "python",
    desc = "Iron: cell navigation and <M-CR> send",
    callback = function(ev)
        local bufnr = ev.buf
        local opts = { noremap = true, silent = true, buffer = bufnr }

        -- ]c — jump to next cell divider (#%% or # %%)
        vim.keymap.set("n", "]c", function()
            local current = vim.fn.line(".")
            local last = vim.fn.line("$")
            for lnum = current + 1, last do
                if vim.fn.getline(lnum):match("^#%s*%%%%") then
                    vim.fn.cursor(lnum, 1)
                    return
                end
            end
        end, vim.tbl_extend("force", opts, { desc = "Jump to next cell" }))

        -- [c — jump to previous cell divider (#%% or # %%)
        vim.keymap.set("n", "[c", function()
            local current = vim.fn.line(".")
            for lnum = current - 1, 1, -1 do
                if vim.fn.getline(lnum):match("^#%s*%%%%") then
                    vim.fn.cursor(lnum, 1)
                    return
                end
            end
        end, vim.tbl_extend("force", opts, { desc = "Jump to previous cell" }))

        -- <M-CR> (Alt+Enter) — send current code block and move to next (Jupyter-style)
        vim.keymap.set("n", "<M-CR>", function()
            require("iron.core").send_code_block(true)
        end, vim.tbl_extend("force", opts, { desc = "Send cell and move to next" }))
    end,
})

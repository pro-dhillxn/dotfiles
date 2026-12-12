local has_make = vim.fn.executable("make") == 1

return {
    'nvim-telescope/telescope.nvim',
    version = '*',
    cmd = "Telescope",
    keys = {
        { '<leader>ff',       '<cmd>Telescope find_files<cr>',                                                             desc = 'Telescope find files' },
        { '<leader>fg',       '<cmd>Telescope live_grep<cr>',                                                              desc = 'Telescope live grep' },
        {
            '<leader>fF',
            function()
                require('telescope.builtin').find_files({
                    find_command = { 'rg', '--files', '--color', 'never', '--hidden', '--glob=!.git' },
                })
            end,
            desc = 'Telescope find files (including hidden)',
        },
        {
            '<leader>fG',
            function()
                require('telescope.builtin').live_grep({ additional_args = { '--hidden', '--glob=!.git' } })
            end,
            desc = 'Telescope live grep (including hidden)',
        },
        { '<leader>fb',       '<cmd>Telescope buffers sort_mru=true sort_lastused=true initial_mode=normal theme=ivy<cr>', desc = 'Telescope buffers' },
        { '<leader>fh',       '<cmd>Telescope help_tags<cr>',                                                              desc = 'Telescope help tags' },
        { '<leader><leader>', '<cmd>Telescope buffers sort_mru=true sort_lastused=true initial_mode=normal theme=ivy<cr>', desc = 'Telescope buffers' },
    },
    dependencies = {
        'nvim-lua/plenary.nvim',
        'nvim-mini/mini.nvim', -- Buffer picker delete action.
        { 'nvim-telescope/telescope-fzf-native.nvim', build = 'make', cond = has_make },
    },
    config = function()
        local function delete_buffers(prompt_bufnr)
            local picker = require("telescope.actions.state").get_current_picker(prompt_bufnr)
            picker:delete_selection(function(selection)
                return require("config.buffers").delete(selection.bufnr, false)
            end)
        end

        local telescope = require("telescope")
        telescope.setup({
            pickers = {
                buffers = {
                    path_display = function(_, path)
                        local parent = vim.fn.fnamemodify(path, ":h:t")
                        local name = vim.fn.fnamemodify(path, ":t")

                        if parent == "." then
                            return name
                        end

                        return parent .. "/" .. name
                    end,
                    attach_mappings = function(_, map)
                        map({ "i", "n" }, "<M-d>", delete_buffers)
                        map("n", "x", delete_buffers)
                        map("n", "q", require("telescope.actions").close)
                        return true
                    end,
                }
            }
        })
        if has_make and not pcall(telescope.load_extension, "fzf") then
            vim.notify_once("Telescope fzf-native could not load; using the default sorter.", vim.log.levels.WARN)
        end
    end
}

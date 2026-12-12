return {
    'nvim-telescope/telescope.nvim',
    version = '*',
    cmd = "Telescope",
    keys = {
        { '<leader>ff',       '<cmd>Telescope find_files<cr>',                                                             desc = 'Telescope find files' },
        { '<leader>fg',       '<cmd>Telescope live_grep<cr>',                                                              desc = 'Telescope live grep' },
        { '<leader>fb',       '<cmd>Telescope buffers sort_mru=true sort_lastused=true initial_mode=normal theme=ivy<cr>', desc = 'Telescope buffers' },
        { '<leader>fh',       '<cmd>Telescope help_tags<cr>',                                                              desc = 'Telescope help tags' },
        { '<leader><leader>', '<cmd>Telescope buffers sort_mru=true sort_lastused=true initial_mode=normal theme=ivy<cr>', desc = 'Telescope buffers' },
    },
    dependencies = {
        'nvim-lua/plenary.nvim',
        -- optional but recommended
        { 'nvim-telescope/telescope-fzf-native.nvim', build = 'make' }
    },
    config = function()
        local actions = require("telescope.actions")
        local action_state = require("telescope.actions.state")
        local buffers = require("config.buffers")

        local function delete_buffers(prompt_bufnr)
            local picker = action_state.get_current_picker(prompt_bufnr)
            picker:delete_selection(function(selection)
                return buffers.delete(selection.bufnr, false)
            end)
        end

        require("telescope").setup({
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
                        map("n", "q", actions.close)
                        return true
                    end,
                }
            }
        })
    end
}

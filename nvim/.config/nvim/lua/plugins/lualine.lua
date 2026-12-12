return {
    'nvim-lualine/lualine.nvim',
    dependencies = { 'nvim-tree/nvim-web-devicons' },
    opts = {
        theme = 'kanagawa',
        tabline = {
            lualine_a = { function()
                local count = #vim.fn.getbufinfo({ buflisted = 1 })
                return "(" .. count .. ")"
            end },
            lualine_b = { 'buffers' },
        },
        sections = { -- Bottom Statusline
            lualine_c = { { 'filename', path = 1 } }
        }

    }
}

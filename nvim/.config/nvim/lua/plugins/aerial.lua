return {
    'stevearc/aerial.nvim',
    opts = {
        -- Disable aerial on files with this many lines
        disable_max_lines = 80000,
        post_parse_symbol = function(bufnr, item, ctx)
            if ctx.backend_name ~= "treesitter" or ctx.lang ~= "sql" then return end
            local symbol, name = ctx.match.symbol, ctx.match.name
            if not (symbol and name and symbol.node:type() == "create_table") then return end
            local previous = name.node:prev_named_sibling()
            if previous and previous:type() == "ERROR" then
                -- The SQL grammar parses the T-SQL temp-table prefix separately.
                local prefix = vim.treesitter.get_node_text(previous, bufnr):match("^%[?(##?)$")
                if prefix then item.name = prefix .. item.name end
            end
        end,
    },
    cmd = { 'AerialToggle' },
    -- Optional dependencies
    dependencies = {
        "nvim-treesitter/nvim-treesitter",
        "nvim-tree/nvim-web-devicons"
    },
}

if vim.fn.executable("ferrodata") ~= 1 then return end

vim.lsp.config("ferrodata", {
    cmd = { "ferrodata" },
    filetypes = { "sql.dbt" },
    root_dir = function(bufnr, on_dir)
        local root = vim.b[bufnr].dbt_root
        if root then on_dir(root) end
    end,
    get_language_id = function() return "sql" end,
})

vim.lsp.enable("ferrodata")

if vim.fn.executable("ferrodata") ~= 1 then return end

vim.lsp.config("ferrodata", {
    cmd = { "ferrodata" },
    filetypes = { "sql" },
    root_markers = { { "dbt_project.yml", "dbt_project.yaml" } },
    workspace_required = true,
})

vim.lsp.enable("ferrodata")

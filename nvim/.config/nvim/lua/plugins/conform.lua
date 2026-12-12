local languages = require("config.languages")
local formatters = {}
if languages.enabled("lua") then formatters.lua = { "stylua" } end
if languages.enabled("python") then formatters.python = { "ruff_organize_imports", "ruff_format" } end

return {
    "stevearc/conform.nvim",
    event = { "BufReadPre", "BufNewFile" },
    opts = {
        formatters_by_ft = formatters,
        format_on_save = {
            lsp_format = "fallback",
            timeout_ms = 10000,
        },
    },

    keys = {
        {
            "<leader>ft",
            function() require("conform").format({ async = true }) end,
            desc = "Format buffer",
        },
    },
}

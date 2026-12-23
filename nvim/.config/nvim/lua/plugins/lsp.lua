local languages = require("config.languages")

local function ensure_stylua()
    if #vim.api.nvim_list_uis() == 0 or vim.fn.executable("stylua") == 1 then return end
    local registry = require("mason-registry")
    if registry.is_installed("stylua") then return end

    local function install(pkg)
        if pkg:is_installed() or pkg:is_installing() or pkg:is_uninstalling() then return end
        pkg:install({}, vim.schedule_wrap(function(success)
            if not success then
                vim.notify("Mason could not install StyLua; see :MasonLog.", vim.log.levels.WARN)
            end
        end))
    end

    local ok, pkg = pcall(registry.get_package, "stylua")
    if ok then
        install(pkg)
    else
        registry.refresh(vim.schedule_wrap(function()
            local found, refreshed = pcall(registry.get_package, "stylua")
            if found then
                install(refreshed)
            else
                vim.notify("StyLua is missing from the Mason registry; try :MasonUpdate.", vim.log.levels.WARN)
            end
        end))
    end
end

return {
    -- 1. blink.cmp — declare first so it's clearly a dep of the LSP setup
    {
        "saghen/blink.cmp",
        version = "1.*",
        event = "InsertEnter",
        opts = {
            keymap = { preset = "super-tab" },
            cmdline = {
                enabled = true
            },
            appearance = { nerd_font_variant = "mono" },
            sources = { default = { "lsp", "path", "snippets", "buffer" } },
            -- https://cmp.saghen.dev/configuration/completion.html#menu
            completion = {
                documentation = { auto_show = true, auto_show_delay_ms = 200 },
                ghost_text = { enabled = true },
                menu = {
                    draw = {
                        columns = { { "kind_icon" }, { "label", "label_description", gap = 1 }, { "source_name" } },
                    },
                },
            },
            snippets = { preset = "default" },
            fuzzy = { implementation = "prefer_rust_with_warning" },
        },
    },

    -- 2. mason-lspconfig — owns the dep chain for the whole LSP stack
    {
        "mason-org/mason-lspconfig.nvim",
        lazy = false,
        dependencies = {
            {
                "mason-org/mason.nvim",
                opts = {},
                config = function(_, opts)
                    require("mason").setup(opts)
                    vim.api.nvim_create_user_command("ToolsPrune", function()
                        require("config.tools_prune").run()
                    end, { desc = "Review and uninstall Mason packages for disabled groups" })
                    if languages.enabled("lua") then
                        vim.api.nvim_create_autocmd("VimEnter", { once = true, callback = ensure_stylua })
                    end
                end,
            },
            "neovim/nvim-lspconfig",
            "saghen/blink.cmp", -- ensures capabilities patched before servers start
        },
        opts = {
            ensure_installed = languages.mason_servers(),
            automatic_enable = false,
        },
    },
}

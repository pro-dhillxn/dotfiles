return {
    "nvim-treesitter/nvim-treesitter",
    branch = "main",
    build = ":TSUpdate",
    lazy = false,

    config = function()
        local ts = require("nvim-treesitter")

        -- On the `main` branch, setup() only accepts `install_dir`; the old
        -- `highlight`/`indent`/`incremental_selection`/`ensure_installed` keys
        -- are ignored. Parsers are installed explicitly and highlighting is
        -- started per-buffer via `vim.treesitter.start()` below.
        ts.setup({})

        local parsers = {
            "lua",
            "vim",
            "vimdoc",
            "python",
            "sql",
            "markdown", -- required by databricks.nvim (%md magic cell content highlighting)
            "yaml",
            "rust",
            "json",
            "jinja",        -- dbt / Jinja templating in .sql files
            "jinja_inline", -- required by the jinja parser
            "html",
            "htmldjango",
            "html_tags",
            "css",
            "qmljs"
        }

        -- Install any parsers that aren't present yet (async, no-op if installed).
        local installed = ts.get_installed("parsers")
        local have = {}
        for _, p in ipairs(installed) do
            have[p] = true
        end
        local missing = {}
        for _, p in ipairs(parsers) do
            if not have[p] then
                table.insert(missing, p)
            end
        end
        if #missing > 0 then
            ts.install(missing)
        end

        -- The compound filetype keeps the SQL ftplugin while giving dbt its own parser.
        vim.filetype.add({ extension = { sql = require("config.dbt").detect_sql } })
        vim.treesitter.language.register("jinja", "sql.dbt")
        vim.treesitter.query.add_predicate("dbt-sql?", function(_, _, source)
            return type(source) == "number" and vim.bo[source].filetype == "sql.dbt"
        end, { force = true })

        vim.api.nvim_create_autocmd("FileType", {
            group = vim.api.nvim_create_augroup("user_treesitter", { clear = true }),
            callback = function(args)
                local buf = args.buf
                local lang = vim.treesitter.language.get_lang(vim.bo[buf].filetype)
                if not lang or not pcall(vim.treesitter.start, buf, lang) then return end

                -- Keep the ftplugin's indentation if the parser has no indent query.
                if vim.treesitter.query.get(lang, "indents") then
                    vim.bo[buf].indentexpr = "v:lua.require'nvim-treesitter'.indentexpr()"
                end
            end,
        })
    end,
}
-- On windows, tree-sitter build defaults to cl.exe (MSVC) which isn't installed. Fix it by setting CC=gcc to sue our MingW GCC at ~/.local/mingw64/bin/gcc.exe
-- Since we install parsers explicitly, new parsers will also need CC=gcc in the environment where Neovim is launched - otherwise they will fail

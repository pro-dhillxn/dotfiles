return {
    "nvim-treesitter/nvim-treesitter-textobjects",
    config = function()
        local select = require("nvim-treesitter-textobjects.select")

        local map = function(lhs, query)
            vim.keymap.set({ "x", "o" }, lhs, function()
                select.select_textobject(query, "textobjects")
            end, { silent = true })
        end

        -- Functions
        map("af", "@function.outer")
        map("if", "@function.inner")

        -- Classes / structs / impls
        map("ac", "@class.outer")
        map("ic", "@class.inner")

        -- Blocks { ... }
        map("ab", "@block.outer")
        map("ib", "@block.inner")

        -- Parameters
        map("aa", "@parameter.outer")
        map("ia", "@parameter.inner")

        -- Conditionals
        map("ai", "@conditional.outer")
        map("ii", "@conditional.inner")

        -- Loops
        map("al", "@loop.outer")
        map("il", "@loop.inner")

        -- Function calls
        map("aC", "@call.outer")
        map("iC", "@call.inner")
    end
}

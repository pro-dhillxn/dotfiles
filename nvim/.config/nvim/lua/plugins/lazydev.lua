return {
    "folke/lazydev.nvim",
    cond = require("config.languages").enabled("lua"),
    ft = "lua",
    cmd = "LazyDev",
    opts = {
        library = {
            { path = "${3rd}/luv/library", words = { "vim%.uv" } },
        },
    },
}

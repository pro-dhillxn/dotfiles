return {
    "nvim-mini/mini.files",
    version = "*",
    config = function()
        local files = require("mini.files")
        files.setup()
        require("config.mini_files_git").setup(files)
        vim.keymap.set("n", "<leader>e", function() files.open() end, { desc = "Open file explorer" })
    end,
}

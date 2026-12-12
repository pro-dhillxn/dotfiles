return {
    "nvim-mini/mini.nvim",
    cmd = "Bdelete",
    keys = {
        { "<leader>bd", "<cmd>Bdelete<CR>", desc = "Delete buffer" },
        { "<leader>bD", "<cmd>Bdelete!<CR>", desc = "Force delete buffer" },
    },
    config = function()
        vim.api.nvim_create_user_command("Bdelete", function(opts)
            require("config.buffers").delete(vim.api.nvim_get_current_buf(), opts.bang)
        end, { bang = true, desc = "Delete current buffer without closing its file windows" })
    end,
}

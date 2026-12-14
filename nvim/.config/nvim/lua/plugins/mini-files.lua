return {
    "nvim-mini/mini.files",
    version = "*",
    config = function()
        local files = require("mini.files")
        files.setup()
        require("config.mini_files_git").setup(files)
        vim.keymap.set("n", "<leader>e", function()
            -- Anchor on the current file (if it exists on disk) so the explorer
            -- selects it, then expand the branch up to the launch directory.
            local buf_path = vim.api.nvim_buf_get_name(0)
            local anchor = (vim.bo.buftype == ""
                and (vim.fn.filereadable(buf_path) == 1 or vim.fn.isdirectory(buf_path) == 1))
                and buf_path or nil
            -- `false` skips restoring a previous explorer state for this anchor,
            -- so the revealed chain is always fresh.
            files.open(anchor, false)
            files.reveal_cwd()
        end, { desc = "Open file explorer (revealing current file)" })
    end,
}

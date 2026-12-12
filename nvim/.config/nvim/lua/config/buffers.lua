local M = {}

function M.delete(bufnr, force)
    if not vim.api.nvim_buf_is_valid(bufnr) then
        return false
    end
    if vim.bo[bufnr].filetype == "aerial" then
        vim.notify("Delete the buffer from its file window, not the Aerial outline.", vim.log.levels.WARN)
        return false
    end
    if not force and vim.bo[bufnr].modified then
        vim.notify("Buffer has unsaved changes. Save it or use :Bdelete! in its window.", vim.log.levels.WARN)
        return false
    end

    local bufremove = require("mini.bufremove")
    local aerial = package.loaded["aerial"]
    if aerial then
        -- Close the outlines attached to this buffer before switching its windows.
        for _, winid in ipairs(vim.fn.win_findbuf(bufnr)) do
            if vim.api.nvim_win_is_valid(winid) and aerial.is_open({ winid = winid }) then
                vim.api.nvim_win_call(winid, aerial.close)
            end
        end
    end
    return bufremove.delete(bufnr, force) == true
end

return M

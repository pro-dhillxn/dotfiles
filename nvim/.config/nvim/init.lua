if vim.fn.has("win32") == 1 then
    vim.env.PATH = vim.env.PATH .. ";C:\\Program Files\\nodejs"

    vim.env.PATH = (vim.env.USERPROFILE or "") .. "\\apps\\bin;" .. vim.env.PATH
    -- Use Git Bash as default shell on Windows
    vim.opt.shell = '"C:\\Program Files\\Git\\bin\\bash.exe"'
    vim.opt.shellcmdflag = "-lc"
    vim.opt.shellquote = ""
    vim.opt.shellxquote = ""
end

require("config")

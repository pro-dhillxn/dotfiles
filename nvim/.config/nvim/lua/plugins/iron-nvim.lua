return {
    'Vigemus/iron.nvim',
    cond = require("config.languages").enabled("python"),
    ft = "python",
    config = function()
        require("config.iron-nvim")
    end,
}

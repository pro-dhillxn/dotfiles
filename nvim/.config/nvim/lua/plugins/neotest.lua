local languages = require("config.languages")
local python, rust = languages.enabled("python"), languages.enabled("rust")

local dependencies = {
    "nvim-neotest/nvim-nio",
    "antoinemadec/FixCursorHold.nvim",
    "nvim-treesitter/nvim-treesitter",
}
if python then dependencies[#dependencies + 1] = "nvim-neotest/neotest-python" end

return {
    "nvim-neotest/neotest",
    cond = python or rust,
    dependencies = dependencies,
    keys = {
        { "<leader>tt", function() require("neotest").run.run() end,                     desc = "Run nearest test" },
        { "<leader>tf", function() require("neotest").run.run(vim.fn.expand("%")) end,   desc = "Run current file" },
        { "<leader>ts", function() require("neotest").summary.toggle() end,              desc = "Toggle test summary" },
        { "<leader>to", function() require("neotest").output.open({ enter = true }) end, desc = "Show test output" },
        { "<leader>tO", function() require("neotest").output_panel.toggle() end,         desc = "Toggle output panel" },
        { "<leader>tS", function() require("neotest").run.stop() end,                    desc = "Stop test" },
    },
    config = function()
        local adapters = {}
        if rust then adapters[#adapters + 1] = require("rustaceanvim.neotest") end
        if python then adapters[#adapters + 1] = require("neotest-python") end
        require("neotest").setup({ adapters = adapters })
    end,
}

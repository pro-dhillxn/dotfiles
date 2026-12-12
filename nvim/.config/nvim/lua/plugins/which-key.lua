return {
  "folke/which-key.nvim",
  event = "VeryLazy",
  opts = {
    spec = {
      { "<leader>s", group = "selection", mode = "x" },
      { "<leader>r", group = "run / rename" },
      { "<leader>b", group = "buffer" },
      { "<leader>f", group = "file" },
      { "<leader>d", group = "dbt" },
      { "<leader>t", group = "terminal" },
      { "<leader>a", group = "aerial" },
    },
  },
  keys = {
    {
      "<leader>?",
      function()
        require("which-key").show({ global = false })
      end,
      desc = "Buffer Local Keymaps (which-key)",
    },
  },
}

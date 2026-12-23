local images = require('config.languages').enabled('markdown_images')

return {
    'MeanderingProgrammer/render-markdown.nvim',
    ft = { 'markdown' },
    dependencies = {
        'nvim-treesitter/nvim-treesitter',
        'nvim-tree/nvim-web-devicons',
        {
            'folke/snacks.nvim',
            cond = images,
            opts = {
                image = {
                    formats = {}, -- Inline previews only; don't take over opening files.
                    math = { enabled = false },
                    config = function(opts)
                        table.insert(opts.img_dirs, 'Attachments') -- Obsidian's note-relative folder
                        -- Use the bundled mmdc wrapper only when no Mermaid CLI is installed.
                        if vim.fn.has('unix') == 1 and vim.fn.executable('mmdc') == 0
                            and vim.fn.executable('merman-cli') == 1 then
                            vim.env.PATH = vim.env.PATH .. ':' .. vim.fn.stdpath('config') .. '/bin'
                        end
                    end,
                },
            },
        },
    },
    ---@module 'render-markdown'
    ---@type render.md.UserConfig
    opts = {
        render_modes = { 'n', 'c', 't' },
        -- Snacks anchors diagrams to the closing fence, which code styling hides.
        code = images and { disable = { 'mermaid' } } or nil,
    },
}

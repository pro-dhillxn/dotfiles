local api = vim.api
local root = vim.fn.getcwd()
local data = vim.fn.stdpath("data")
local fixtures = assert(vim.env.NVIM_TEST_DIR, "Run this script with bash tests/run.sh")

vim.opt.runtimepath:prepend(root)
vim.opt.runtimepath:append(root .. "/after")
vim.opt.runtimepath:append(data .. "/site")
local mini = data .. "/lazy/mini.nvim"
assert(vim.fn.isdirectory(mini) == 1, "Missing plugin: " .. mini .. " (install it before running tests)")
vim.opt.runtimepath:append(mini)
vim.cmd("filetype plugin on")

local function fixture(name, lines)
    local path = fixtures .. "/" .. name
    assert(vim.fn.writefile(lines, path) == 0)
    return path
end

local function test_buffer_deletion()
    require("plugins.bufremove").config()
    local path = fixture("split.txt", { "on disk" })
    vim.cmd.edit(path)
    local buf = api.nvim_get_current_buf()
    vim.cmd.vsplit()
    local wins = api.nvim_tabpage_list_wins(0)
    assert(#wins == 2, "Expected two file splits")

    local function check_deleted()
        assert(vim.fn.buflisted(buf) == 0, "Buffer is still listed")
        assert(vim.deep_equal(api.nvim_tabpage_list_wins(0), wins), "Buffer deletion changed the split layout")
        for _, win in ipairs(wins) do
            assert(api.nvim_win_get_buf(win) ~= buf, "A split still shows the deleted buffer")
        end
    end

    api.nvim_buf_set_lines(buf, 0, 1, false, { "unsaved" })
    vim.cmd.Bdelete()
    assert(vim.fn.buflisted(buf) == 1 and vim.bo[buf].modified, "Unforced deletion discarded unsaved changes")
    assert(api.nvim_buf_get_lines(buf, 0, 1, false)[1] == "unsaved", "The edit was lost")
    for _, win in ipairs(wins) do
        assert(api.nvim_win_is_valid(win) and api.nvim_win_get_buf(win) == buf, "Refused deletion changed a split")
    end

    vim.cmd("edit!")
    vim.cmd.Bdelete()
    check_deleted()

    vim.cmd.edit(path)
    buf = api.nvim_get_current_buf()
    for _, win in ipairs(wins) do api.nvim_win_set_buf(win, buf) end
    api.nvim_buf_set_lines(buf, 0, 1, false, { "discard me" })
    vim.cmd("Bdelete!")
    check_deleted()
    assert(vim.fn.readfile(path)[1] == "on disk", "Forced deletion wrote changes to disk")
    vim.cmd.only()
end

local function test_python_cell_highlighting()
    assert(vim.treesitter.language.add("python"), "Missing Python parser; install it with :TSInstall python")
    api.nvim_create_autocmd("FileType", {
        pattern = "python",
        callback = function(event) vim.treesitter.start(event.buf, "python") end,
    })

    local python = fixture("cells.py", { "# %% first", "#%%", "# ordinary comment", "label = '# %% not a cell'" })
    local plain = fixture("plain.txt", { "# %% not Python" })
    local win = api.nvim_get_current_win()

    local function headings_at(row, col)
        local count = 0
        for _, capture in ipairs(vim.treesitter.get_captures_at_pos(0, row, col)) do
            if capture.capture == "markup.heading" then count = count + 1 end
        end
        return count
    end

    for _ = 1, 3 do
        vim.cmd.edit(python)
        assert(vim.bo.filetype == "python", "Fixture is not a Python buffer")
        assert(vim.treesitter.get_parser(0)):parse()
        assert(headings_at(0, 0) == 1 and headings_at(1, 0) == 1, "Expected one heading per Python cell divider")
        assert(headings_at(2, 0) == 0 and headings_at(3, 10) == 0, "Highlighted a non-divider")
        assert(#vim.fn.getmatches(win) == 0, "Python cell highlighting added a window-local match")

        vim.cmd.edit(plain)
        assert(api.nvim_get_current_win() == win, "Fixture left the test window")
        assert(headings_at(0, 0) == 0 and #vim.fn.getmatches(win) == 0, "Cell highlighting leaked to plain text")
    end
end

local function test_tools_prune()
    local profile = vim.fn.stdpath("config") .. "/lua/config/local.lua"
    assert(vim.startswith(profile, fixtures .. "/"))
    vim.fn.mkdir(vim.fs.dirname(profile), "p")
    local dir = fixtures .. "/mock package"
    vim.fn.mkdir(dir .. "/bin", "p")
    fixture("mock package/bin/tool", { string.rep("x", 1024 * 1024 - 1) })

    local mapping = { lua_ls = "lua-language-server", rust_analyzer = "rust-analyzer", ruff = "ruff",
        ty = "ty", html = "html-lsp", tailwindcss = "tailwindcss-language-server", htmx = "htmx-lsp" }
    package.loaded["mason-lspconfig"] = { get_mappings = function() return { lspconfig_to_package = mapping } end }
    package.loaded["mason-registry"] = {
        get_installed_package_names = function()
            return { "unrelated", "htmx-lsp", "html-lsp", "ruff", "ty", "rust-analyzer", "stylua", "lua-language-server" }
        end,
        get_package = function(name)
            return {
                is_installing = function() return name == "lua-language-server" end,
                is_uninstalling = function() return false end,
                get_receipt = function() return { is_present = function() return true end } end,
                get_install_path = function() return dir end,
            }
        end,
    }
    local prompt, removed, answer, notice
    local confirm, clients, notify = vim.fn.confirm, vim.lsp.get_clients, vim.notify
    vim.notify = function(message) notice = message end
    vim.lsp.get_clients = function() return { { name = "ty" } } end
    vim.fn.confirm = function(message, _, default)
        assert(default == 1)
        prompt = message
        return answer
    end
    api.nvim_create_user_command("MasonUninstall", function(opts) removed = opts.fargs end, { nargs = "+" })
    local prune = require("config.tools_prune").run
    prune()
    assert(not prompt and not removed, "Missing profile must not trigger pruning")
    assert(notice:find("htmx-lsp\n  unrelated", 1, true) and not notice:find("ruff"), notice)
    vim.fn.writefile({ "return { python = false, lua = false, rust = false, web = true }" }, profile)
    answer = 1
    prune()
    assert(prompt:find("htmx-lsp\n  unrelated", 1, true) and not prompt:find("html-lsp", 1, true), prompt)
    assert(prompt:find("3.0 MiB", 1, true) and not removed, "Cancel must not uninstall packages")
    answer = 2
    prune()
    assert(vim.deep_equal(removed, { "ruff", "rust-analyzer", "stylua" }), vim.inspect(removed))
    removed, prompt = nil, nil
    vim.fn.writefile({ "return { python = true }" }, profile)
    prune()
    assert(not prompt and not removed, "Enabled and omitted groups must be preserved")
    vim.fn.confirm, vim.lsp.get_clients, vim.notify = confirm, clients, notify
end

local failed = false
for _, test in ipairs({
    { "buffer deletion", test_buffer_deletion },
    { "Python cell highlighting", test_python_cell_highlighting },
    { "Mason tool pruning", test_tools_prune },
}) do
    local ok, err = xpcall(test[2], debug.traceback)
    if ok then
        print("PASS " .. test[1])
    else
        failed = true
        io.stderr:write("FAIL " .. test[1] .. ": " .. err .. "\n")
    end
end
if failed then vim.cmd.cquit() end

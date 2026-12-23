local M = {}

-- Sum package files only; don't follow links into other installations.
local function size_mib(path)
    local bytes = 0
    for name, kind in vim.fs.dir(path, { depth = math.huge }) do
        if kind == "file" then
            local stat = vim.uv.fs_lstat(vim.fs.joinpath(path, name))
            if stat then bytes = bytes + stat.size end
        end
    end
    return bytes / 1024 / 1024
end

function M.run()
    local registry = require("mason-registry")
    local mapping = require("mason-lspconfig").get_mappings().lspconfig_to_package
    local eligible = require("config.languages").prunable_packages(mapping)
    for _, client in ipairs(vim.lsp.get_clients()) do
        if mapping[client.name] then eligible[mapping[client.name]] = false end
    end

    local packages, unmanaged, total = {}, {}, 0
    local lines = {}
    for _, name in ipairs(registry.get_installed_package_names()) do
        -- false means protected; nil means no configured group owns this package.
        if eligible[name] == nil then
            table.insert(unmanaged, name)
        elseif eligible[name] then
            local pkg = registry.get_package(name)
            if not pkg:is_installing() and not pkg:is_uninstalling() and pkg:get_receipt():is_present() then
                local size = size_mib(pkg:get_install_path())
                total = total + size
                table.insert(packages, name)
                table.insert(lines, ("  %-30s %6.1f MiB"):format(name, size))
            end
        end
    end
    local report = ""
    if #unmanaged > 0 then
        table.sort(unmanaged)
        report = "Not in any group (kept; review with :Mason):\n  " .. table.concat(unmanaged, "\n  ") .. "\n\n"
    end
    if #packages == 0 then
        vim.notify(report .. "No Mason packages eligible for pruning.")
        return
    end

    table.insert(lines, 1, report .. "Mason packages for explicitly disabled groups:\n")
    table.insert(lines, ("\nUninstall disabled tools only (~%.1f MiB)?"):format(total))
    if vim.fn.confirm(table.concat(lines, "\n"), "&Cancel\n&Uninstall", 1) == 2 then
        vim.cmd.MasonUninstall(unpack(packages))
    end
end

return M

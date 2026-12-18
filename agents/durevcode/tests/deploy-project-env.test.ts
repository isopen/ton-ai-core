import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repoRoot = resolve(__dirname, '../../..');
const deployScript = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy-kvm.sh');
const envExec = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'project-env-exec.sh');
const envLib = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'project-env-lib.sh');

describe('KVM project env isolation', () => {
    test('derives safe slugs and short project usernames', () => {
        const result = spawnSync('bash', ['-c', [
            'source "$1"',
            'slug="$(project_env_slug "Agents/Gram Browser")"',
            'printf "%s\\n" "$slug"',
            'printf "%s\\n" "$(project_env_user "$slug")"',
        ].join('; '), 'bash', envLib], { encoding: 'utf8' });
        expect(result.status).toBe(0);
        const [slug, user] = result.stdout.trim().split('\n');
        expect(slug).toBe('agents-gram-browser');
        expect(user).toMatch(/^dvp-[a-z0-9-]+$/);
        expect(user.length).toBeLessThanOrEqual(31);
        const longSlug = spawnSync('bash', ['-c', 'source "$1"; project_env_slug "agents/a-very-long-subproject-path-that-must-be-truncated"', 'bash', envLib], { encoding: 'utf8' });
        expect(longSlug.status).toBe(0);
        expect(longSlug.stdout.trim().length).toBeLessThanOrEqual(48);
        const invalid = spawnSync('bash', ['-c', 'source "$1"; project_env_validate_subpath "../secrets"', 'bash', envLib], { encoding: 'utf8' });
        expect(invalid.status).not.toBe(0);
    });

    test('injects credential env literally and does not execute values', () => {
        const dir = mkdtempSync(join(tmpdir(), 'deploy-env-exec-'));
        try {
            const cred = join(dir, 'cred');
            mkdirSync(cred, { recursive: true });
            const marker = join(dir, 'marker');
            writeFileSync(join(cred, 'env'), [
                'FOO=bar baz',
                'QUOTED="hello world"',
                'SINGLE=\'single value\'',
                'EXPORTED=ok',
                `LITERAL=$(touch ${marker})`,
                '# comment',
                'not valid line',
                '',
            ].join('\n'));
            const result = spawnSync('bash', [envExec, '/bin/bash', '-c', 'printf "%s|%s|%s|%s|%s" "$FOO" "$QUOTED" "$SINGLE" "$EXPORTED" "$LITERAL"'], {
                encoding: 'utf8',
                env: { ...process.env, CREDENTIALS_DIRECTORY: cred },
            });
            expect(result.status).toBe(0);
            expect(result.stdout).toBe('bar baz|hello world|single value|ok|$(touch ' + marker + ')');
            expect(existsSync(marker)).toBe(false);
            const missing = spawnSync('bash', [envExec, '/bin/true'], {
                encoding: 'utf8',
                env: { ...process.env, CREDENTIALS_DIRECTORY: join(dir, 'missing') },
            });
            expect(missing.status).toBe(78);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('validates and plans per-subproject env mappings without printing secrets', () => {
        const dir = mkdtempSync(join(tmpdir(), 'deploy-project-env-'));
        try {
            const project = join(dir, 'repo');
            mkdirSync(join(project, 'packages', 'foo'), { recursive: true });
            const envFile = join(dir, 'foo.env');
            writeFileSync(envFile, 'TOP_SECRET=do-not-print\n');
            const secrets = join(dir, 'runtime.env');
            writeFileSync(secrets, 'TELEGRAM_BOT_API_TOKEN=x\nDUREVCODE_CHAT_ID=1\n');
            const result = spawnSync('bash', [
                deployScript,
                '--dry-run',
                '--project', project,
                '--secrets', secrets,
                '--project-env', `packages/foo=${envFile}`,
                '--project-command', 'packages/foo=npm start',
            ], { encoding: 'utf8' });
            expect(result.status).toBe(0);
            expect(result.stdout).toContain('vcpus: 2');
            expect(result.stdout).toContain('packages/foo -> /etc/durevcode/projects/packages-foo.env');
            expect(result.stdout).toContain('unit command: npm start');
            expect(result.stdout).not.toContain('do-not-print');
            const mismatched = spawnSync('bash', [
                deployScript,
                '--dry-run',
                '--project', project,
                '--secrets', secrets,
                '--project-command', 'packages/foo=npm start',
            ], { encoding: 'utf8' });
            expect(mismatched.status).not.toBe(0);
            expect(mismatched.stderr).toContain('requires matching --project-env');
            const traversal = spawnSync('bash', [
                deployScript,
                '--dry-run',
                '--project', project,
                '--secrets', secrets,
                '--project-env', `../evil=${envFile}`,
            ], { encoding: 'utf8' });
            expect(traversal.status).not.toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('uses systemd credentials and restricts sudo for the service user', () => {
        const serviceTpl = readFileSync(join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'durevcode.service.tpl'), 'utf8');
        const projectTpl = readFileSync(join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'durevcode-project.service.tpl'), 'utf8');
        const provision = readFileSync(join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'provision.sh'), 'utf8');
        const deploy = readFileSync(deployScript, 'utf8');
        expect(serviceTpl).toContain('LoadCredential=env:/etc/durevcode/runtime.env');
        expect(serviceTpl).not.toContain('EnvironmentFile=');
        expect(serviceTpl).toContain('InaccessiblePaths=/etc/durevcode');
        expect(projectTpl).toContain('User=__PROJECT_USER__');
        expect(projectTpl).toContain('LoadCredential=env:/etc/durevcode/projects/__SLUG__.env');
        expect(projectTpl).not.toContain('EnvironmentFile=');
        expect(projectTpl).toContain('NoNewPrivileges=true');
        expect(projectTpl).toContain('ProtectHome=true');
        expect(projectTpl).toContain('InaccessiblePaths=/etc/durevcode');
        expect(provision).toContain('harden_service_user');
        expect(provision).toContain('install_project_envs');
        expect(provision).toContain('install -m 0600 -o root -g root');
        expect(deploy).toContain('--project-env');
        expect(deploy).toContain('--project-command');
        expect(deploy).toContain('ADMIN_USER="durevcode-admin"');
    });

    test('defaults to two vCPUs and keeps libvirt autostart disabled', () => {
        const deploy = readFileSync(deployScript, 'utf8');
        expect(deploy).toContain('CPUS="2"');
        expect(deploy).toContain('--cpus <n>               vCPU count (default: 2)');
        expect(deploy).toContain('apply_domain_vcpus');
        expect(deploy).toContain('autostart "$NAME" --disable');
        expect(deploy).not.toMatch(/virsh_cmd autostart "\$NAME" >/);
        const doc = readFileSync(join(repoRoot, 'agents', 'durevcode', 'docs', 'deploy-kvm.md'), 'utf8');
        expect(doc).toContain('--cpus 2');
        expect(doc).toContain('autostart disabled');
    });

    test('provisions Node.js 24.9 or newer for the dsh engine', () => {
        const provision = readFileSync(join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'provision.sh'), 'utf8');
        expect(provision).toContain('setup_24.x');
        expect(provision).toContain('24009');
        expect(provision).not.toContain('setup_22.x');
        expect(provision).toContain('@deepseek-ai/dsh@0.2.2-rc.5');
        const doc = readFileSync(join(repoRoot, 'agents', 'durevcode', 'docs', 'deploy-kvm.md'), 'utf8');
        expect(doc).toContain('Node.js 24');
        expect(doc).toContain('>=24.9.0');
    });
});

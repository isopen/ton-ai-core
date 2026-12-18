import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repoRoot = resolve(__dirname, '../../..');
const deployScript = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy-docker.sh');
const provisionDocker = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'provision-docker.sh');
const deployKvm = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy-kvm.sh');
const provisionKvm = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'provision.sh');
const stageAuth = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'stage-auth.sh');
const pullEdits = join(repoRoot, 'agents', 'durevcode', 'scripts', 'pull-docker-edits.sh');
const editBaselineLib = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'edit-baseline-lib.sh');
const makefile = join(repoRoot, 'Makefile');
const dockerfile = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'docker', 'Dockerfile');

type ComposeService = {
    image?: string;
    build?: { context?: string; dockerfile?: string; args?: Record<string, string> };
    working_dir?: string;
    command?: string[];
    environment?: Record<string, string>;
    volumes?: string[];
    profiles?: string[];
    init?: boolean;
    restart?: string;
    deploy?: { resources?: { limits?: { cpus?: string; memory?: string } } };
};

type ComposeFile = {
    services: Record<string, ComposeService>;
};

const yaml = require('js-yaml') as { load: (input: string) => ComposeFile };

describe('Docker Compose deployment', () => {
    test('dry-run prints the compose plan without secrets or state changes', () => {
        const dir = mkdtempSync(join(tmpdir(), 'deploy-docker-plan-'));
        try {
            const project = join(dir, 'repo');
            mkdirSync(join(project, 'packages', 'foo'), { recursive: true });
            const envFile = join(dir, 'foo.env');
            writeFileSync(envFile, 'FOO_SECRET=project-secret-value\n');
            const secrets = join(dir, 'runtime.env');
            writeFileSync(secrets, 'TELEGRAM_BOT_API_TOKEN=bot-secret-token\nDUREVCODE_CHAT_ID=-1001\n');
            const stateRoot = join(dir, 'state');
            const env = { ...process.env, XDG_STATE_HOME: stateRoot };
            const result = spawnSync('bash', [
                deployScript,
                '--dry-run',
                '--name', 'my-docker',
                '--project', project,
                '--secrets', secrets,
                '--project-env', `packages/foo=${envFile}`,
                '--project-command', 'packages/foo=npm start',
                '--copy-auth',
                '--cpus', '2',
                '--memory', '4096',
            ], { encoding: 'utf8', env });
            expect(result.status).toBe(0);
            expect(result.stdout).toContain('durevcode docker compose deployment plan');
            expect(result.stdout).toContain('mode: live');
            expect(result.stdout).toContain('compose project: durevcode-my-docker');
            expect(result.stdout).toContain('workspace (host):');
            expect(result.stdout).toContain('packages/foo -> /srv/projects/my-docker/packages/foo');
            expect(result.stdout).toContain('service project-packages-foo');
            expect(result.stdout).toContain('cpus: 2');
            expect(result.stdout).toContain('memory: 4096 MiB');
            expect(result.stdout).not.toContain('bot-secret-token');
            expect(result.stdout).not.toContain('project-secret-value');
            expect(existsSync(join(stateRoot, 'durevcode'))).toBe(false);
            const missingMapping = spawnSync('bash', [
                deployScript,
                '--dry-run',
                '--project', project,
                '--secrets', secrets,
                '--project-command', 'packages/foo=npm start',
            ], { encoding: 'utf8', env });
            expect(missingMapping.status).not.toBe(0);
            expect(missingMapping.stderr).toContain('requires matching --project-env');
            const traversal = spawnSync('bash', [
                deployScript,
                '--dry-run',
                '--project', project,
                '--secrets', secrets,
                '--project-env', `../evil=${envFile}`,
            ], { encoding: 'utf8', env });
            expect(traversal.status).not.toBe(0);
            const badCpus = spawnSync('bash', [
                deployScript,
                '--dry-run',
                '--project', project,
                '--secrets', secrets,
                '--cpus', '0',
            ], { encoding: 'utf8', env });
            expect(badCpus.status).not.toBe(0);
            const badMemory = spawnSync('bash', [
                deployScript,
                '--dry-run',
                '--project', project,
                '--secrets', secrets,
                '--memory', 'abc',
            ], { encoding: 'utf8', env });
            expect(badMemory.status).not.toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('stages sources and secrets, renders compose services and drives docker compose', () => {
        const dir = mkdtempSync(join(tmpdir(), 'deploy-docker-run-'));
        try {
            const home = join(dir, 'host-home');
            mkdirSync(join(home, '.codex'), { recursive: true });
            mkdirSync(join(home, '.dsh'), { recursive: true });
            mkdirSync(join(home, '.claude'), { recursive: true });
            mkdirSync(join(home, '.local', 'share', 'opencode-console', 'cli'), { recursive: true });
            writeFileSync(join(home, '.codex', 'config.toml'), [
                'model_provider = "opencode-console"',
                `auth = { command = "${home}/.local/share/opencode-console/cli/opencode-console", args = ["token"] }`,
                '',
            ].join('\n'));
            writeFileSync(join(home, '.codex', 'auth.json'), '{"token":"auth"}\n');
            writeFileSync(join(home, '.codex', 'hooks.json'), JSON.stringify({
                hooks: {
                    PreToolUse: [{ hooks: [{ type: 'command', command: `${home}/.local/share/opencode-console/cli/opencode-console hook codex` }] }],
                },
            }) + '\n');
            writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({
                apiKeyHelper: `${home}/.local/share/opencode-console/cli/opencode-console token`,
                hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: `${home}/.local/share/opencode-console/cli/opencode-console`, args: ['hook', 'claude-code'] }] }] },
            }) + '\n');
            writeFileSync(join(home, '.claude.json'), '{"hasCompletedOnboarding":true}\n');
            writeFileSync(join(home, '.dsh', '.credentials.yaml'), 'key: value\n');
            writeFileSync(join(home, '.dsh', 'cordis.patch.yml'), `- {"insert":[{"id":"opencode-console","name":"${home}/.local/share/opencode-console/cli/dsh-plugin.js"}]}\n`);
            writeFileSync(join(home, '.local', 'share', 'opencode-console', 'cli', 'index.js'), `const target = "${home}/.local/share/opencode-console/cli/opencode-console"\n`);
            writeFileSync(join(home, '.local', 'share', 'opencode-console', 'claude-code.json'), JSON.stringify({
                paths: { settings: `${home}/.claude/settings.json` },
                command: [`${home}/.local/share/opencode-console/cli/opencode-console`],
            }) + '\n');
            writeFileSync(join(home, '.local', 'share', 'opencode-console', 'credential.json'), '{"token":"console-auth"}\n');

            const source = join(dir, 'durevcode-src');
            mkdirSync(join(source, '.opencode', 'mcp', 'rag-memory'), { recursive: true });
            mkdirSync(join(source, 'dist'), { recursive: true });
            mkdirSync(join(source, 'node_modules'), { recursive: true });
            writeFileSync(join(source, 'Makefile'), 'all:\n');
            writeFileSync(join(source, '.env'), 'SOURCE_SECRET=skip\n');
            writeFileSync(join(source, '.env.example'), 'SOURCE_SECRET=\n');
            writeFileSync(join(source, 'dist', 'old.js'), 'old\n');
            writeFileSync(join(source, 'node_modules', 'x.js'), 'x\n');
            const sourceGit = (args: string[]) => spawnSync('git', args, { cwd: source, encoding: 'utf8' });
            expect(sourceGit(['init', '-q']).status).toBe(0);
            expect(sourceGit(['config', 'user.email', 'test@example.com']).status).toBe(0);
            expect(sourceGit(['config', 'user.name', 'Test User']).status).toBe(0);
            expect(sourceGit(['add', '-A']).status).toBe(0);
            expect(sourceGit(['commit', '-qm', 'source baseline']).status).toBe(0);

            const project = join(dir, 'project');
            mkdirSync(join(project, 'packages', 'foo'), { recursive: true });
            mkdirSync(join(project, 'node_modules'), { recursive: true });
            writeFileSync(join(project, 'app.js'), 'const app = true;\n');
            writeFileSync(join(project, '.env'), 'PROJECT_SECRET=skip\n');
            writeFileSync(join(project, '.env.example'), 'PROJECT_SECRET=\n');
            writeFileSync(join(project, 'node_modules', 'x.js'), 'x\n');
            writeFileSync(join(project, 'packages', 'foo', 'index.js'), 'ok\n');

            const envFile = join(dir, 'foo.env');
            writeFileSync(envFile, 'FOO_SECRET=project-secret-value\n');
            const secrets = join(dir, 'runtime.env');
            writeFileSync(secrets, 'export TELEGRAM_BOT_API_TOKEN="bot-secret-token"\r\nDUREVCODE_CHAT_ID=-1001\n');

            const stateRoot = join(dir, 'state');
            const bin = join(dir, 'bin');
            mkdirSync(bin);
            const logFile = join(dir, 'docker.log');
            const dockerStub = join(bin, 'docker');
            writeFileSync(dockerStub, [
                '#!/usr/bin/env bash',
                'printf \'%s\\n\' "$*" >> "$DOCKER_LOG"',
                'if [[ "${1:-}" == "compose" && "${2:-}" == "version" ]]; then exit 0; fi',
                'if [[ "${1:-}" == "compose" && "$*" == *" ps -q durevcode"* ]]; then printf \'fakecontainer\\n\'; exit 0; fi',
                'if [[ "${1:-}" == "inspect" ]]; then printf \'true\\n\'; exit 0; fi',
                'exit 0',
            ].join('\n'));
            chmodSync(dockerStub, 0o755);
            const opencodeStub = join(bin, 'opencode');
            writeFileSync(opencodeStub, [
                '#!/usr/bin/env bash',
                'if [[ "$*" == *"auth export"* ]]; then',
                '  printf \'[{"integrationID":"opencode","label":"Personal","active":true,"value":{"type":"oauth","access":"fixture-access"}}]\\n\'',
                '  exit 0',
                'fi',
                'exit 1',
            ].join('\n'));
            chmodSync(opencodeStub, 0o755);
            const env = {
                ...process.env,
                HOME: home,
                XDG_STATE_HOME: stateRoot,
                PATH: `${bin}:${process.env.PATH ?? ''}`,
                DOCKER_LOG: logFile,
            };
            const baseArgs = [
                deployScript,
                '--name', 'my-docker',
                '--project', project,
                '--durevcode-source', source,
                '--secrets', secrets,
                '--project-env', `packages/foo=${envFile}`,
                '--project-command', 'packages/foo=npm start --flag "$FLAG"',
                '--engines', 'opencode,codex',
                '--cpus', '2',
                '--memory', '4096',
                '--copy-auth',
                '--mode', 'snapshot',
            ];
            const result = spawnSync('bash', baseArgs, { encoding: 'utf8', env });
            expect(result.status).toBe(0);
            expect(result.stderr).toBe('');

            const stateDir = join(stateRoot, 'durevcode', 'docker', 'my-docker');
            const workspace = join(stateDir, 'workspace');
            const stateDurevcode = join(stateDir, 'durevcode');
            const stateHome = join(stateDir, 'home');
            const secretsDir = join(stateDir, 'secrets');

            expect(existsSync(join(workspace, 'app.js'))).toBe(true);
            expect(existsSync(join(workspace, '.env.example'))).toBe(true);
            expect(existsSync(join(workspace, 'packages', 'foo', 'index.js'))).toBe(true);
            expect(existsSync(join(workspace, '.env'))).toBe(false);
            expect(existsSync(join(workspace, 'node_modules'))).toBe(false);

            expect(existsSync(join(stateDurevcode, 'Makefile'))).toBe(true);
            expect(existsSync(join(stateDurevcode, '.env.example'))).toBe(true);
            expect(existsSync(join(stateDurevcode, '.env'))).toBe(false);
            expect(existsSync(join(stateDurevcode, 'dist', 'old.js'))).toBe(false);
            expect(existsSync(join(stateDurevcode, 'node_modules'))).toBe(false);

            const runtimeEnv = join(secretsDir, 'runtime.env');
            expect(statSync(runtimeEnv).mode & 0o777).toBe(0o600);
            const runtimeText = readFileSync(runtimeEnv, 'utf8');
            expect(runtimeText).toContain('TELEGRAM_BOT_API_TOKEN=bot-secret-token');
            expect(runtimeText).toContain('DUREVCODE_CHAT_ID=-1001');
            expect(runtimeText).not.toContain('export ');
            expect(runtimeText).not.toContain('"');
            const projectEnv = join(secretsDir, 'project-envs', 'packages-foo.env');
            expect(statSync(projectEnv).mode & 0o777).toBe(0o600);
            expect(readFileSync(projectEnv, 'utf8')).toBe('FOO_SECRET=project-secret-value\n');
            expect(existsSync(join(workspace, 'packages-foo.env'))).toBe(false);

            expect(readFileSync(join(stateHome, '.codex', 'config.toml'), 'utf8')).toContain('opencode-console');
            expect(readFileSync(join(stateHome, '.codex', 'config.toml'), 'utf8')).toContain('/home/durevcode/.local/share/opencode-console/cli/opencode-console');
            expect(readFileSync(join(stateHome, '.codex', 'config.toml'), 'utf8')).not.toContain(home);
            expect(readFileSync(join(stateHome, '.codex', 'auth.json'), 'utf8')).toContain('auth');
            expect(readFileSync(join(stateHome, '.codex', 'hooks.json'), 'utf8')).toContain('/home/durevcode/.local/share/opencode-console/cli/opencode-console');
            expect(readFileSync(join(stateHome, '.claude', 'settings.json'), 'utf8')).toContain('/home/durevcode/.local/share/opencode-console/cli/opencode-console');
            expect(readFileSync(join(stateHome, '.claude', 'settings.json'), 'utf8')).not.toContain(home);
            expect(readFileSync(join(stateHome, '.claude.json'), 'utf8')).toContain('hasCompletedOnboarding');
            expect(readFileSync(join(stateHome, '.dsh', '.credentials.yaml'), 'utf8')).toContain('key: value');
            expect(readFileSync(join(stateHome, '.dsh', 'cordis.patch.yml'), 'utf8')).toContain('/home/durevcode/.local/share/opencode-console/cli/dsh-plugin.js');
            expect(readFileSync(join(stateHome, '.local/share/opencode-console/cli/index.js'), 'utf8')).toContain('/home/durevcode/.local/share/opencode-console/cli/opencode-console');
            expect(readFileSync(join(stateHome, '.local/share/opencode-console/claude-code.json'), 'utf8')).toContain('/home/durevcode/.claude/settings.json');
            expect(readFileSync(join(stateHome, '.local/share/opencode-console/credential.json'), 'utf8')).toContain('console-auth');
            const authExport = join(stateHome, '.local/share/opencode/auth-export.json');
            expect(statSync(authExport).mode & 0o777).toBe(0o600);
            expect(readFileSync(authExport, 'utf8')).toContain('fixture-access');

            expect(existsSync(join(stateDir, 'baseline', 'durevcode', 'Makefile'))).toBe(true);
            expect(existsSync(join(stateDir, 'baseline', 'durevcode', '.env'))).toBe(false);
            expect(existsSync(join(stateDir, 'baseline', 'durevcode', '.env.example'))).toBe(true);
            expect(existsSync(join(stateDir, 'baseline', 'workspace', 'app.js'))).toBe(true);
            expect(existsSync(join(stateDir, 'baseline', 'workspace', '.env'))).toBe(false);

            const deployDir = join(stateDir, 'deploy');
            expect(statSync(join(deployDir, 'provision-docker.sh')).mode & 0o111).not.toBe(0);
            expect(statSync(join(deployDir, 'project-env-exec.sh')).mode & 0o111).not.toBe(0);
            expect(existsSync(join(deployDir, 'setup-rag.cjs'))).toBe(true);
            expect(readFileSync(join(stateDir, 'docker', 'Dockerfile'), 'utf8')).toContain('FROM node:24-bookworm');

            const composeRaw = readFileSync(join(stateDir, 'compose.yml'), 'utf8');
            const compose = yaml.load(composeRaw.replace(/\$\$/g, '$'));
            const services = compose.services;
            expect(Object.keys(services).sort()).toEqual(['durevcode', 'project-packages-foo', 'provision']);
            expect(services.durevcode.image).toBe('durevcode-docker-my-docker:local');
            expect(services.durevcode.build).toEqual({
                context: './docker',
                dockerfile: 'Dockerfile',
                args: {
                    DUREVCODE_UID: String(process.getuid()),
                    DUREVCODE_GID: String(process.getgid()),
                },
            });
            expect(services.durevcode.working_dir).toBe('/opt/durevcode/agents/durevcode');
            expect(services.durevcode.environment?.DUREVCODE_DIR).toBe('/srv/projects/my-docker');
            expect(services.durevcode.environment?.CREDENTIALS_DIRECTORY).toBe('/run/secrets/durevcode');
            expect(services.durevcode.volumes).toEqual(expect.arrayContaining([
                './durevcode:/opt/durevcode',
                './workspace:/srv/projects/my-docker',
                './home:/home/durevcode',
                './deploy:/opt/durevcode-deploy:ro',
                './secrets/runtime.env:/run/secrets/durevcode/env:ro',
            ]));
            expect(services.durevcode.restart).toBe('unless-stopped');
            expect(services.durevcode.init).toBe(true);
            expect(services.durevcode.deploy?.resources?.limits).toEqual({ cpus: '2', memory: '4096M' });
            expect(services.provision.profiles).toEqual(['deploy']);
            expect(services.provision.volumes).toEqual(expect.arrayContaining([
                './secrets:/run/deploy',
                './deploy:/opt/durevcode-deploy:ro',
            ]));
            expect(services.provision.restart).toBe('no');
            const projectService = services['project-packages-foo'];
            expect(projectService.working_dir).toBe('/srv/projects/my-docker/packages/foo');
            expect(projectService.command?.[projectService.command.length - 1]).toBe('npm start --flag "$FLAG"');
            expect(projectService.environment?.CREDENTIALS_DIRECTORY).toBe('/run/secrets');
            expect(projectService.volumes).toEqual(expect.arrayContaining([
                './workspace:/srv/projects/my-docker',
                './project-homes/packages-foo:/home/project',
                './secrets/project-envs/packages-foo.env:/run/secrets/env:ro',
            ]));
            expect(projectService.restart).toBe('on-failure');
            expect(projectService.deploy?.resources?.limits).toEqual({ cpus: '2', memory: '4096M' });

            const dockerLog = readFileSync(logFile, 'utf8');
            expect(dockerLog).toContain('compose -f');
            expect(dockerLog).toContain('build durevcode');
            expect(dockerLog).toContain('--profile deploy run --rm provision');
            expect(dockerLog).toContain('up -d --remove-orphans');
            expect(dockerLog).toContain('ps -q durevcode');

            const duplicate = spawnSync('bash', baseArgs, { encoding: 'utf8', env });
            expect(duplicate.status).not.toBe(0);
            expect(duplicate.stderr).toContain('already exists; pass --update');

            const badCommitFlag = spawnSync('bash', [...baseArgs, '--update', '--commit-edits'], { encoding: 'utf8', env });
            expect(badCommitFlag.status).not.toBe(0);
            expect(badCommitFlag.stderr).toContain('--commit-edits requires --pull-edits');

            writeFileSync(join(stateDurevcode, 'Makefile'), 'all:\n# container edit\n');
            const blocked = spawnSync('bash', [...baseArgs, '--update'], { encoding: 'utf8', env });
            expect(blocked.status).not.toBe(0);
            expect(blocked.stderr).toContain('unpulled Docker edits detected');
            expect(readFileSync(join(source, 'Makefile'), 'utf8')).toBe('all:\n');

            const pullCommit = spawnSync('bash', [
                ...baseArgs,
                '--update',
                '--pull-edits',
                '--commit-edits',
                '--edits-branch', 'docker-test',
            ], { encoding: 'utf8', env });
            expect(pullCommit.status).toBe(0);
            expect(pullCommit.stdout).toContain('Pulling durevcode edits into');
            expect(readFileSync(join(source, 'Makefile'), 'utf8')).toBe('all:\n# container edit\n');
            expect(sourceGit(['branch', '--show-current']).stdout.trim()).toBe('docker-test');
            expect(sourceGit(['log', '-1', '--format=%s']).stdout.trim()).toBe('Pull Docker edits from my-docker (durevcode)');

            writeFileSync(join(workspace, 'app.js'), "const app = 'container';\n");
            const pullWorkspace = spawnSync('bash', [...baseArgs, '--update', '--pull-edits'], { encoding: 'utf8', env });
            expect(pullWorkspace.status).toBe(0);
            expect(pullWorkspace.stdout).toContain('Pulling workspace edits into');
            expect(readFileSync(join(project, 'app.js'), 'utf8')).toBe("const app = 'container';\n");
            expect(readFileSync(join(workspace, 'app.js'), 'utf8')).toBe("const app = 'container';\n");

            rmSync(join(project, 'app.js'));
            writeFileSync(join(project, 'updated.js'), 'const updated = true;\n');
            const update = spawnSync('bash', [...baseArgs, '--update'], { encoding: 'utf8', env });
            expect(update.status).toBe(0);
            expect(existsSync(join(workspace, 'app.js'))).toBe(false);
            expect(existsSync(join(workspace, 'updated.js'))).toBe(true);
            expect(statSync(join(secretsDir, 'runtime.env')).mode & 0o777).toBe(0o600);

            const destroy = spawnSync('bash', [deployScript, '--name', 'my-docker', '--destroy'], { encoding: 'utf8', env });
            expect(destroy.status).toBe(0);
            expect(existsSync(stateDir)).toBe(false);
            const destroyLog = readFileSync(logFile, 'utf8');
            expect(destroyLog).toContain('down --remove-orphans');
            expect(destroyLog).toContain('image rm -f durevcode-docker-my-docker:local');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('live mode uses host git worktrees and switches to snapshot and back', () => {
        const dir = mkdtempSync(join(tmpdir(), 'deploy-docker-live-'));
        try {
            const source = join(dir, 'source');
            mkdirSync(join(source, 'agents', 'durevcode'), { recursive: true });
            writeFileSync(join(source, 'Makefile'), 'all:\n');
            writeFileSync(join(source, 'agents', 'durevcode', 'index.ts'), 'export const live = true;\n');
            const project = join(dir, 'project');
            mkdirSync(join(project, 'packages', 'app'), { recursive: true });
            writeFileSync(join(project, 'app.js'), 'const app = true;\n');
            writeFileSync(join(project, 'packages', 'app', 'index.js'), 'export default 1;\n');
            writeFileSync(join(project, '.env.vercel.template'), 'DEPLOY_TEMPLATE=1\n');
            const git = (cwd: string, args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
            for (const repo of [source, project]) {
                expect(git(repo, ['init', '-q']).status).toBe(0);
                expect(git(repo, ['config', 'user.email', 'test@example.com']).status).toBe(0);
                expect(git(repo, ['config', 'user.name', 'Test User']).status).toBe(0);
                expect(git(repo, ['add', '-A']).status).toBe(0);
                expect(git(repo, ['commit', '-qm', 'baseline']).status).toBe(0);
            }
            const secrets = join(dir, 'runtime.env');
            writeFileSync(secrets, 'TELEGRAM_BOT_API_TOKEN=bot-token\nDUREVCODE_CHAT_ID=-1001\n');
            const stateRoot = join(dir, 'state');
            const bin = join(dir, 'bin');
            mkdirSync(bin);
            const dockerStub = join(bin, 'docker');
            writeFileSync(dockerStub, [
                '#!/usr/bin/env bash',
                'if [[ "${1:-}" == "compose" && "${2:-}" == "version" ]]; then exit 0; fi',
                'if [[ "${1:-}" == "compose" && "$*" == *" ps -q durevcode"* ]]; then printf \'fakecontainer\\n\'; exit 0; fi',
                'if [[ "${1:-}" == "inspect" ]]; then printf \'true\\n\'; exit 0; fi',
                'exit 0',
            ].join('\n'));
            chmodSync(dockerStub, 0o755);
            const env = {
                ...process.env,
                HOME: join(dir, 'home'),
                XDG_STATE_HOME: stateRoot,
                PATH: `${bin}:${process.env.PATH ?? ''}`,
            };
            const baseArgs = [
                deployScript,
                '--name', 'my-live',
                '--project', project,
                '--durevcode-source', source,
                '--secrets', secrets,
                '--engines', 'opencode,codex',
            ];
            const first = spawnSync('bash', baseArgs, { encoding: 'utf8', env });
            expect(first.status).toBe(0);
            const stateDir = join(stateRoot, 'durevcode', 'docker', 'my-live');
            const liveSource = join(stateDir, 'live', 'durevcode');
            const liveWorkspace = join(stateDir, 'live', 'workspace');
            expect(readFileSync(join(stateDir, 'mode'), 'utf8').trim()).toBe('live');
            expect(existsSync(join(liveSource, '.git'))).toBe(true);
            expect(existsSync(join(liveWorkspace, '.git'))).toBe(true);
            expect(readFileSync(join(liveSource, 'agents', 'durevcode', 'index.ts'), 'utf8')).toContain('live = true');
            expect(readFileSync(join(liveWorkspace, 'app.js'), 'utf8')).toBe('const app = true;\n');
            expect(existsSync(join(liveWorkspace, '.env.vercel.template'))).toBe(false);
            expect(git(liveWorkspace, ['status', '--porcelain']).stdout.trim()).toBe('');
            expect(existsSync(join(stateDir, 'baseline'))).toBe(false);

            const liveCompose = yaml.load(readFileSync(join(stateDir, 'compose.yml'), 'utf8').replace(/\$\$/g, '$'));
            expect(liveCompose.services.durevcode.volumes).toEqual(expect.arrayContaining([
                './live/durevcode:/opt/durevcode',
                './live/workspace:/srv/projects/my-live',
                './runtime-workspace/.opencode/opencode.json:/srv/projects/my-live/.opencode/opencode.json:ro',
                './runtime-workspace/.opencode/rag-memory.md:/srv/projects/my-live/.opencode/rag-memory.md',
                './runtime-workspace/.opencode/mcp/rag-memory:/srv/projects/my-live/.opencode/mcp/rag-memory:ro',
            ]));
            expect(liveCompose.services.provision.environment?.WORKSPACE_RUNTIME_DIR).toBe('/opt/durevcode-runtime');
            expect(liveCompose.services.provision.environment?.DUREVCODE_DEPLOY_MODE).toBe('live');
            expect(liveCompose.services.provision.volumes).toEqual(expect.arrayContaining([
                './live/durevcode:/opt/durevcode',
                './live/workspace:/srv/projects/my-live',
                './runtime-workspace:/opt/durevcode-runtime',
            ]));

            writeFileSync(join(liveWorkspace, 'app.js'), "const app = 'agent edit';\n");
            expect(readFileSync(join(liveWorkspace, 'app.js'), 'utf8')).toContain('agent edit');
            const blocked = spawnSync('bash', [...baseArgs, '--update', '--mode', 'snapshot'], { encoding: 'utf8', env });
            expect(blocked.status).not.toBe(0);
            expect(blocked.stderr).toContain('live worktrees contain unpulled changes');
            expect(readFileSync(join(liveWorkspace, 'app.js'), 'utf8')).toContain('agent edit');

            expect(git(liveWorkspace, ['checkout', '--', 'app.js']).status).toBe(0);
            const switched = spawnSync('bash', [...baseArgs, '--update', '--mode', 'snapshot'], { encoding: 'utf8', env });
            expect(switched.status).toBe(0);
            expect(readFileSync(join(stateDir, 'mode'), 'utf8').trim()).toBe('snapshot');
            expect(readFileSync(join(stateDir, 'workspace', 'app.js'), 'utf8')).toBe('const app = true;\n');
            expect(existsSync(join(stateDir, 'baseline', 'workspace', 'app.js'))).toBe(true);
            const snapshotCompose = yaml.load(readFileSync(join(stateDir, 'compose.yml'), 'utf8').replace(/\$\$/g, '$'));
            expect(snapshotCompose.services.durevcode.volumes).toEqual(expect.arrayContaining([
                './durevcode:/opt/durevcode',
                './workspace:/srv/projects/my-live',
            ]));
            expect(snapshotCompose.services.provision.environment?.WORKSPACE_RUNTIME_DIR).toBeUndefined();
            expect(snapshotCompose.services.provision.environment?.DUREVCODE_DEPLOY_MODE).toBe('snapshot');

            writeFileSync(join(source, 'new-file.txt'), 'from host commit\n');
            expect(git(source, ['add', '-A']).status).toBe(0);
            expect(git(source, ['commit', '-qm', 'add new file']).status).toBe(0);
            const backToLive = spawnSync('bash', [...baseArgs, '--update'], { encoding: 'utf8', env });
            expect(backToLive.status).toBe(0);
            expect(readFileSync(join(stateDir, 'mode'), 'utf8').trim()).toBe('live');
            expect(readFileSync(join(liveSource, 'new-file.txt'), 'utf8')).toBe('from host commit\n');
            const liveComposeAgain = yaml.load(readFileSync(join(stateDir, 'compose.yml'), 'utf8').replace(/\$\$/g, '$'));
            expect(liveComposeAgain.services.durevcode.volumes).toEqual(expect.arrayContaining([
                './live/durevcode:/opt/durevcode',
                './live/workspace:/srv/projects/my-live',
            ]));
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('provisioning script builds Node 24 toolchains and RAG without systemd', () => {
        const provision = readFileSync(provisionDocker, 'utf8');
        const provisionSh = readFileSync(provisionKvm, 'utf8');
        const deployKvmSource = readFileSync(deployKvm, 'utf8');
        const stageAuthSource = readFileSync(stageAuth, 'utf8');
        expect(provision).toContain('24009');
        expect(provision).toContain('make rebuild-durevcode');
        expect(provision).toContain('setup-rag.cjs');
        expect(provision).toContain('import_opencode_auth');
        expect(provision).toContain('opencode --standalone auth import');
        expect(provision).toContain('auth-export.json');
        expect(provisionSh).toContain('import_opencode_auth');
        expect(provisionSh).toContain('opencode --standalone auth import');
        expect(provisionSh).toContain('auth-export.json');
        expect(deployKvmSource).toContain('stage-auth.sh');
        expect(stageAuthSource).toContain('auth export');
        expect(stageAuthSource).toContain('.claude/settings.json');
        expect(stageAuthSource).toContain('.codex/hooks.json');
        expect(stageAuthSource).toContain('sed -i');
        expect(provision).toContain('@deepseek-ai/dsh@0.2.2-rc.5');
        expect(provision).toContain('--allow-scripts=@anthropic-ai/claude-code');
        expect(provision).toContain('--allow-scripts=@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs');
        expect(provision).toContain('init_workspace_git');
        expect(provision).not.toContain('systemctl');
        expect(provision).not.toContain('sudo ');
        const docker = readFileSync(dockerfile, 'utf8');
        expect(docker).toContain('FROM node:24-bookworm');
        expect(docker).toContain('npm install -g npm@12.2.3');
        expect(docker).toContain('rustup target add wasm32-unknown-unknown');
        expect(docker).toContain('wasm-bindgen.github.io/wasm-pack/installer/init.sh');
        expect(provision).toContain('wasm-bindgen.github.io/wasm-pack/installer/init.sh');
        expect(provision).toContain('wasm-pack --version');
        expect(docker).not.toContain('NPM_CONFIG_UPDATE_NOTIFIER');
        expect(docker).toContain('DUREVCODE_UID');
        expect(docker).toContain('wasm-pack');
        expect(docker).toContain('USER ${DUREVCODE_UID}:${DUREVCODE_GID}');
        const docs = readFileSync(join(repoRoot, 'agents', 'durevcode', 'docs', 'deploy-docker.md'), 'utf8');
        expect(docs).toContain('./agents/durevcode/scripts/deploy-docker.sh');
        expect(docs).toContain('--project-command');
        expect(docs).toContain('docker-buildx');
        expect(docs).toContain('.claude/settings.json');
        expect(docs).toContain('opencode auth export');
        expect(docs).toContain('pull-docker-edits.sh');
        expect(docs).toContain('--mode <live|snapshot>');
        expect(docs).toContain('live/durevcode');
        expect(docs).toContain('runtime-workspace');
        expect(docs).toContain('--pull-edits');
        expect(docs).toContain('--commit-edits');
        expect(docs).toContain('--force');
        expect(docs).toContain('make docker-edits-check');
        const deploy = readFileSync(deployScript, 'utf8');
        expect(deploy).toContain('docker buildx version');
        expect(deploy).toContain('stage-auth.sh');
        expect(deploy).toContain('edit_snapshot_state');
        const pullEditsSource = readFileSync(pullEdits, 'utf8');
        expect(pullEditsSource).toContain('--source');
        expect(pullEditsSource).toContain('--apply');
        expect(pullEditsSource).toContain('--commit');
        expect(pullEditsSource).toContain('--check');
        expect(readFileSync(editBaselineLib, 'utf8')).toContain('edit_snapshot_state');
        const makefileText = readFileSync(makefile, 'utf8');
        expect(makefileText).toContain('docker-edits-check:');
        expect(makefileText).toContain('docker-edits-apply:');
        expect(makefileText).toContain('docker-edits-commit:');
        const deployFlags = readFileSync(deployScript, 'utf8');
        expect(deployFlags).toContain('--pull-edits');
        expect(deployFlags).toContain('--commit-edits');
        expect(deployFlags).toContain('--edits-branch');
        expect(deployFlags).toContain('--force');
        expect(deployFlags).toContain('preflight_docker_edits');
        expect(deployFlags).toContain('--mode <live|snapshot>');
        expect(deployFlags).toContain('prepare_live_mode');
        expect(provision).toContain('DUREVCODE_DEPLOY_MODE');
        expect(provision).toContain('WORKSPACE_RUNTIME_DIR');
        expect(provision).toContain('GIT_DIR=/nonexistent');
        const readme = readFileSync(join(repoRoot, 'agents', 'durevcode', 'README.md'), 'utf8');
        expect(readme).toContain('docs/deploy-docker.md');
        const rootPkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
        expect(rootPkg.allowScripts?.['onnxruntime-node']).toBe(true);
        expect(rootPkg.allowScripts?.protobufjs).toBe(true);
        expect(rootPkg.allowScripts?.['@parcel/watcher']).toBe(true);
        expect(spawnSync('bash', ['-n', deployScript]).status).toBe(0);
        expect(spawnSync('bash', ['-n', provisionDocker]).status).toBe(0);
        expect(spawnSync('bash', ['-n', deployKvm]).status).toBe(0);
        expect(spawnSync('bash', ['-n', provisionKvm]).status).toBe(0);
        expect(spawnSync('bash', ['-n', stageAuth]).status).toBe(0);
        expect(spawnSync('bash', ['-n', pullEdits]).status).toBe(0);
        expect(spawnSync('bash', ['-n', editBaselineLib]).status).toBe(0);
    });
});

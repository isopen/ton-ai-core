import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repoRoot = resolve(__dirname, '../../..');
const deployScript = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy-docker.sh');
const provisionDocker = join(repoRoot, 'agents', 'durevcode', 'scripts', 'deploy', 'provision-docker.sh');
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
            writeFileSync(join(home, '.codex', 'config.toml'), 'model_provider = "opencode-console"\n');
            writeFileSync(join(home, '.codex', 'auth.json'), '{"token":"auth"}\n');
            writeFileSync(join(home, '.dsh', '.credentials.yaml'), 'key: value\n');

            const source = join(dir, 'durevcode-src');
            mkdirSync(join(source, '.opencode', 'mcp', 'rag-memory'), { recursive: true });
            mkdirSync(join(source, 'dist'), { recursive: true });
            mkdirSync(join(source, 'node_modules'), { recursive: true });
            writeFileSync(join(source, 'Makefile'), 'all:\n');
            writeFileSync(join(source, '.env'), 'SOURCE_SECRET=skip\n');
            writeFileSync(join(source, '.env.example'), 'SOURCE_SECRET=\n');
            writeFileSync(join(source, 'dist', 'old.js'), 'old\n');
            writeFileSync(join(source, 'node_modules', 'x.js'), 'x\n');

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
            expect(readFileSync(join(stateHome, '.codex', 'auth.json'), 'utf8')).toContain('auth');
            expect(readFileSync(join(stateHome, '.dsh', '.credentials.yaml'), 'utf8')).toContain('key: value');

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

    test('provisioning script builds Node 24 toolchains and RAG without systemd', () => {
        const provision = readFileSync(provisionDocker, 'utf8');
        expect(provision).toContain('24009');
        expect(provision).toContain('make rebuild-durevcode');
        expect(provision).toContain('setup-rag.cjs');
        expect(provision).toContain('@deepseek-ai/dsh@0.2.2-rc.5');
        expect(provision).toContain('init_workspace_git');
        expect(provision).not.toContain('systemctl');
        expect(provision).not.toContain('sudo ');
        const docker = readFileSync(dockerfile, 'utf8');
        expect(docker).toContain('FROM node:24-bookworm');
        expect(docker).toContain('DUREVCODE_UID');
        expect(docker).toContain('wasm-pack');
        expect(docker).toContain('USER ${DUREVCODE_UID}:${DUREVCODE_GID}');
        const docs = readFileSync(join(repoRoot, 'agents', 'durevcode', 'docs', 'deploy-docker.md'), 'utf8');
        expect(docs).toContain('./agents/durevcode/scripts/deploy-docker.sh');
        expect(docs).toContain('--project-command');
        const readme = readFileSync(join(repoRoot, 'agents', 'durevcode', 'README.md'), 'utf8');
        expect(readme).toContain('docs/deploy-docker.md');
        expect(spawnSync('bash', ['-n', deployScript]).status).toBe(0);
        expect(spawnSync('bash', ['-n', provisionDocker]).status).toBe(0);
    });
});

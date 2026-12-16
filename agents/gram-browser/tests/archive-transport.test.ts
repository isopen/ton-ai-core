jest.mock('@ton-ai/telegram/dist/telegram-service', () => ({
    TelegramService: class {
        constructor(_opts?: unknown) {}
    },
}));
jest.mock('@ton-ai/telegram/dist/types', () => ({
    serializePeer: (peer: unknown) => peer,
    TELEGRAM_WS_DC_OPTIONS: [],
}));
jest.mock('@/worker/worker-adapter', () => ({
    TelegramWorkerClient: class {},
}));

const { WorkerTelegramService } = require('../src/utils/worker-telegram-service') as {
    WorkerTelegramService: new (sessionId: string) => any;
};

describe('archive transport wiring', () => {
    test('fetchDialogs forwards folder and pagination options to the worker client', async () => {
        const svc = new WorkerTelegramService('test-session');
        const calls: any[] = [];
        (svc as any).workerClient = {
            getDialogs: async (opts: any) => {
                calls.push(opts);
                return { type: 'dialogsResult', result: { dialogs: [], archiveFolder: null, hasMore: false, nextOffset: null } };
            },
        };
        const offsetPeer = { _: 'inputPeerUser', user_id: '12', access_hash: '34' };
        const result = await svc.fetchDialogs({
            folderId: 1,
            limit: 50,
            offsetId: 120,
            offsetDate: 1012,
            offsetPeer,
        });
        expect(calls).toEqual([{
            limit: 50,
            folderId: 1,
            offsetId: 120,
            offsetDate: 1012,
            offsetPeer,
        }]);
        expect(result).toEqual({ dialogs: [], archiveFolder: null, hasMore: false, nextOffset: null });

        await svc.fetchDialogs();
        expect(calls[1]).toEqual({
            limit: 100,
            folderId: 0,
            offsetId: 0,
            offsetDate: 0,
            offsetPeer: undefined,
        });
    });
});

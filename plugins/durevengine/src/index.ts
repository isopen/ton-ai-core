import { DurevcodeBackendBase } from './backend';

export * from './backend';
export * from './backend-types';
export * from './components';
export * from './desktop-apps';
export * from './engine-store';
export * from './provider';
export * from './skills';
export * from './tool-protocol';
export * from './types';

export class DurevcodePlugin extends DurevcodeBackendBase {
    readonly metadata = {
        name: 'durevcode',
        version: '0.1.0',
        description: 'Provider-agnostic Durev agent engine for TON AI Core',
        author: 'TON AI Core Team',
        dependencies: [] as string[]
    };
}

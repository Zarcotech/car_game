export class DataContractError extends Error {
    readonly path: string;

    constructor(message: string, path = '$') {
        super(`${path}: ${message}`);
        this.name = 'DataContractError';
        this.path = path;
    }
}

export class DataSourceError extends Error {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = 'DataSourceError';
    }
}

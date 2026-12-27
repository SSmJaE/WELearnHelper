/** Cache successful no-argument requests, including their values, for this tab. */
export function sessionCached<T>(key: string, request: () => Promise<T>): () => Promise<T> {
    const storageKey = `welearn:session:v2:${key}`;
    let pending: Promise<T> | undefined;
    return () => {
        if (pending) return pending;
        try {
            const raw = sessionStorage.getItem(storageKey);
            if (raw) {
                const cached = JSON.parse(raw);
                if (cached?.version === 2 && cached.complete === true) {
                    return Promise.resolve(cached.value as T);
                }
            }
        } catch {
            // Restricted or corrupt storage must not prevent a network retry.
        }
        pending = Promise.resolve().then(request).then(value => {
            try {
                sessionStorage.setItem(storageKey, JSON.stringify({ version: 2, complete: true, value }));
            } catch {
                // Keep the successful promise in memory if storage is unavailable.
            }
            return value;
        }, error => {
            pending = undefined;
            throw error;
        });
        return pending;
    };
}

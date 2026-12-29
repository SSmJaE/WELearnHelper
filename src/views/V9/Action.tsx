import { useEffect, useState, useRef } from 'react';
import type { IButtonProps } from '../components/Button';

export default function Action({ children, disabled, onClick, style, className = 'btn' }: IButtonProps & { className?: string }) {
    const [cooling, setCooling] = useState(false);
    const timer = useRef<number>();
    useEffect(() => () => clearTimeout(timer.current), []);
    return <button type="button" style={style} disabled={typeof disabled === 'number' ? cooling : disabled}
        className={className} onClick={() => {
            if (timer.current) return;
            if (typeof disabled === 'number') {
                setCooling(true);
                timer.current = window.setTimeout(() => { setCooling(false); timer.current = undefined; }, disabled);
            }
            onClick?.();
        }}>{children}</button>;
}


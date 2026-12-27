import { useDebounceFn } from "ahooks";
import { useEffect, useState } from "react";

import { animated, config, useSpring } from "@react-spring/web";

import { store, useStore } from "../../store";
import { GenericSetting } from "../../utils/setting";
import Switch from "../components/Switch";
import { isAnswerPermission, saveAnswerPermission } from "../../utils/setting/answer-permissions";

export function ConfigControl({
    genericSetting: { id, valueType, readonly },
}: {
    genericSetting: GenericSetting;
}) {
    const [statusText, setStatusText] = useState("");

    const [spring, api] = useSpring<{ right: string; opacity: number }>(() => ({
        config: {
            ...config.wobbly,
        },
    }));

    const { userSettings } = useStore();

    const value = userSettings[id as keyof typeof userSettings];

    const [localValue, setLocalValue] = useState(value);
    const [saving, setSaving] = useState(false);
    const exerciseMode = id === 'autoCourseRun' || id === 'autoSolve';
    const switchValue = async (next: boolean) => {
        if (exerciseMode) {
            if (!readonly) store.setUserSettings({ [id]: next });
            return;
        }
        if (!isAnswerPermission(id)) { setLocalValue(next); return; }
        if (saving || readonly) return;
        setSaving(true);
        setStatusText("");
        try {
            await saveAnswerPermission(id, next);
            store.userSettings[id] = next;
            setLocalValue(next);
            setStatusText("保存成功");
        } catch { setStatusText("未保存，仍用原设置"); }
        finally {
            setSaving(false);
            setTimeout(() => setStatusText(""), 1500);
        }
    };

    const { run: onChangeDebounced } = useDebounceFn(
        (newValue: any) => {
            if (newValue === value) return;

            // @ts-ignore
            store.userSettings[id as keyof typeof userSettings] = newValue;
            setStatusText("保存成功");

            setTimeout(() => {
                setStatusText("");
            }, 1000);
        },
        {
            wait: 1000,
        },
    );

    useEffect(() => {
        api.start({
            right: statusText ? "0%" : "-100%",
            opacity: statusText ? 1 : 0,
        });
    }, [statusText]);

    useEffect(() => {
        setLocalValue(value);
    }, [value]);

    useEffect(() => {
        if (exerciseMode || isAnswerPermission(id)) return;
        if (id === 'courseRunMaxPages') {
            const pages = Number(localValue);
            if (Number.isInteger(pages) && pages >= 1 && pages <= 200) onChangeDebounced(pages);
            return;
        }
        onChangeDebounced(localValue);
    }, [localValue]);

    let element: JSX.Element;

    switch (valueType) {
        case "string":
            element = (
                <textarea
                    value={localValue as string}
                    onBlur={(e) => setLocalValue(e.target.value)}
                    onChange={(e) => setLocalValue(e.target.value)}
                    disabled={readonly}
                    style={{
                        resize: "none",
                        height: 40,
                        fontSize: 16,
                        lineHeight: "normal",
                    }}
                ></textarea>
            );

            break;
        case "number":
            element = (
                <input
                    type={"number"}
                    value={localValue as number}
                    {...(id === 'courseRunMaxPages' ? { min: 1, max: 200 } : {})}
                    onBlur={(e) => setLocalValue(e.target.value)}
                    onChange={(e) => setLocalValue(e.target.value)}
                    style={{
                        width: 60,
                        textAlign: "center",
                    }}
                    disabled={readonly}
                ></input>
            );

            break;
        case "boolean":
            element = (
                <Switch
                    height={22}
                    checked={(exerciseMode ? value : localValue) as boolean}
                    onChange={switchValue}
                    disabled={readonly || saving}
                />
            );

            break;
    }

    return (
        <div
            style={{
                lineHeight: "normal",
                display: "flex",
                alignItems: "center",
                position: "relative",
            }}
        >
            <animated.div
                style={{
                    position: "relative",
                    marginRight: 4,
                    ...spring,
                }}
            >
                {statusText}
            </animated.div>
            <div
                style={{
                    maxWidth: 200,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                }}
            >
                {element}
            </div>
        </div>
    );
}

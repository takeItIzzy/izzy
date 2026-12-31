import { useEffect, useRef, useState } from 'react';
import type { ButlerModelConfig } from '@izzy/shared';
import { ComposerActionButton } from '@/components/patterns/ComposerActionButton';
import { ComposerShell } from '@/components/patterns/ComposerShell';
import {
  ModelSelectorPopover,
  ModelSheetTrigger,
} from '@/components/patterns/ModelSelectorPopover';
import { VoiceDictationButton } from '@/components/patterns/VoiceDictationButton';
import { Textarea } from '@/components/ui/textarea';
import { useComposerVoice } from '@/features/speech/useComposerVoice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

interface ButlerComposerBaseProps {
  readonly isRunning: boolean;
  readonly modelConfig: ButlerModelConfig;
  readonly onSend: (text: string) => void | Promise<boolean | void>;
  readonly onStop: () => void;
}

export type ButlerComposerProps =
  | (ButlerComposerBaseProps & {
      readonly variant?: 'desktop';
      readonly onChangeModel: (next: ButlerModelConfig) => void;
    })
  | (ButlerComposerBaseProps & {
      readonly variant: 'mobile';
      readonly onOpenModelSheet: () => void;
    });

export function ButlerComposer(props: ButlerComposerProps) {
  const { isRunning, modelConfig, onSend, onStop } = props;
  const isMobile = props.variant === 'mobile';
  const [text, setText] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef(text);
  useEffect(() => {
    textRef.current = text;
  }, [text]);
  const models = useWorkbenchStore((s) => s.models);
  const providers = useWorkbenchStore((s) => s.providers);
  const refreshModels = useWorkbenchStore((s) => s.refreshModels);

  const hasContent = text.trim().length > 0;

  const submit = (overrideText?: string) => {
    const draft = typeof overrideText === 'string' ? overrideText : textRef.current;
    if (!draft.trim()) return;
    setText('');
    textRef.current = '';
    const result = onSend(draft);
    if (result && typeof result.then === 'function') {
      void result.then((ok) => {
        if (ok === false) {
          setText((current) => (current.length === 0 ? draft : current));
        }
      });
    }
  };

  const voice = useComposerVoice({
    getText: () => textRef.current,
    setText: (nextText) => {
      textRef.current = nextText;
      setText(nextText);
    },
    getInputElement: () => textareaRef.current,
    onAutoSend: (finalText) => {
      submit(finalText);
    },
  });

  const actionButton = (
    <ComposerActionButton
      hasContent={hasContent}
      isRunning={isRunning}
      hasPendingUserInput={false}
      canInterrupt={isRunning}
      onSend={() => submit()}
      onStop={onStop}
    />
  );

  const formContent = (
    <ComposerShell
      surface={isMobile ? 'mobile' : 'desktop'}
      voiceAura={voice.shellAura}
      leading={
        props.variant === 'mobile' ? (
          <ModelSheetTrigger
            selection={modelConfig}
            models={models}
            onOpen={props.onOpenModelSheet}
          />
        ) : (
          <ModelSelectorPopover
            selection={modelConfig}
            models={models}
            providers={providers}
            providerLocked={false}
            side="top"
            onSelect={(provider, modelId, thinkingLevel) =>
              props.onChangeModel({ provider, modelId, thinkingLevel })
            }
            onRefreshModels={() => void refreshModels()}
          />
        )
      }
      trailing={
        isMobile ? (
          <>
            {voice.available ? <VoiceDictationButton voice={voice} mobile /> : null}
            <div className="flex size-11 shrink-0 items-center justify-center">{actionButton}</div>
          </>
        ) : (
          <>
            {voice.available ? <VoiceDictationButton voice={voice} /> : null}
            {actionButton}
          </>
        )
      }
    >
      <Textarea
        ref={textareaRef}
        aria-label="给管家发消息"
        value={text}
        rows={1}
        enterKeyHint={isMobile ? 'enter' : undefined}
        onChange={(e) => {
          textRef.current = e.target.value;
          setText(e.target.value);
        }}
        onKeyDown={
          isMobile
            ? undefined
            : (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  submit();
                }
              }
        }
        placeholder={
          isMobile ? '告诉管家你想做什么…' : '告诉管家你想做什么；想先过目再执行就直接说…'
        }
        className={
          isMobile
            ? 'min-h-[42px] max-h-[128px] w-full resize-none border-0 bg-transparent px-3.5 pt-2.5 pb-1 text-[16px] leading-snug shadow-none focus-visible:border-transparent dark:bg-transparent'
            : 'min-h-[44px] max-h-[168px] w-full resize-none border-0 bg-transparent px-3.5 pt-2.5 pb-1 text-[13.5px] leading-relaxed shadow-none focus-visible:border-transparent dark:bg-transparent'
        }
      />
    </ComposerShell>
  );

  if (isMobile) {
    return (
      <form
        style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))' }}
        className="flex shrink-0 flex-col gap-1.5 px-3 pt-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {formContent}
      </form>
    );
  }

  return (
    <div className="shrink-0 px-4 pt-2 pb-3 md:px-6">
      <form
        className="mx-auto max-w-3xl"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {formContent}
      </form>
    </div>
  );
}

import {
  useVoiceDictation,
  type UseVoiceDictationOptions,
  type VoiceDictationController,
} from '@/components/patterns/useVoiceDictation';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export interface ComposerVoiceController extends VoiceDictationController {
  readonly available: boolean;
}

export function useComposerVoice(opts: UseVoiceDictationOptions): ComposerVoiceController {
  const available = useWorkbenchStore((s) => s.speechToTextAvailable);
  const voice = useVoiceDictation({
    ...opts,
    enabled: available && (opts.enabled ?? true),
  });
  return { ...voice, available };
}

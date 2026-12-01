import { Button } from "./button.tsx";
import { Notice } from "./notice.tsx";

export interface VoiceServerConsentProps {
  /** Recognition language as words, e.g. "Korean (South Korea)". */
  readonly language: string;
  readonly className?: string;
  readonly onServer?: () => void;
  readonly onSoniox?: () => void;
  readonly onCancel?: () => void;
}

/**
 * The macOS app's one question before a language this Mac has no on-device recognizer for goes to Apple's servers: what
 * would leave the Mac, how to keep it here instead, and the three answers.
 */
export function VoiceServerConsent({ language, className, onServer, onSoniox, onCancel }: VoiceServerConsentProps) {
  return (
    <Notice
      tone="info"
      title={`Send ${language} audio to Apple?`}
      {...(className === undefined ? {} : { className })}
      actions={
        <>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="secondary" size="sm" onClick={onSoniox}>
            Choose Soniox
          </Button>
          <Button variant="primary" size="sm" onClick={onServer}>
            Use Apple's servers
          </Button>
        </>
      }
    >
      This Mac has no on-device recognizer for {language}, so macOS would send what you say to Apple's servers to turn
      it into text. Doriterm never keeps or sends the audio itself. To keep it on this Mac, add {language} in System
      Settings
      {" > "}Keyboard{" > "}Dictation; once macOS has downloaded it, dictation runs on this Mac again on its own. Your
      answer is kept for {language}.
    </Notice>
  );
}

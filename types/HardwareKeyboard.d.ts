declare global {
  interface OpenDeskHardwareKeyboardBackend {
    readonly family: string;
    readonly transport: string;
    readonly protocol: string;
  }

  interface OpenDeskHardwareKeyboardDevice extends OpenDeskHardwareKeyboardBackend {
    readonly id: string;
    readonly firmware?: string;
  }

  interface OpenDeskHardwareKeyboardCapabilities {
    readonly enabled: boolean;
    readonly supported: boolean;
    readonly platform: string;
    readonly reason?: 'disabled' | 'unsupported';
    readonly backends: readonly OpenDeskHardwareKeyboardBackend[];
  }

  type OpenDeskHardwareKeyboardFailure = Omit<OpenDeskESP32HIDFailure, 'deviceId' | 'firmware'> & {
    readonly device?: OpenDeskHardwareKeyboardDevice;
  };
  type OpenDeskHardwareKeyboardReady = Omit<OpenDeskESP32HIDReady, 'deviceId' | 'firmware'> & {
    readonly device: OpenDeskHardwareKeyboardDevice & { readonly firmware: string };
  };
  type OpenDeskHardwareKeyboardAcknowledged = Omit<OpenDeskESP32HIDAcknowledged, 'deviceId' | 'firmware'> & {
    readonly device: OpenDeskHardwareKeyboardDevice & { readonly firmware: string };
  };
  type OpenDeskHardwareKeyboardUnknownAttempt = Omit<OpenDeskESP32HIDUnknownAttempt, 'deviceId' | 'firmware'> & {
    readonly device?: OpenDeskHardwareKeyboardDevice;
  };
  type OpenDeskHardwareKeyboardPendingAttempt = Omit<OpenDeskESP32HIDPendingAttempt, 'deviceId' | 'firmware'> & {
    readonly device?: OpenDeskHardwareKeyboardDevice;
  };

  type OpenDeskHardwareKeyboardStatusResult = OpenDeskHardwareKeyboardReady | OpenDeskHardwareKeyboardPendingAttempt | OpenDeskHardwareKeyboardFailure;
  type OpenDeskHardwareKeyboardTapResult = OpenDeskHardwareKeyboardAcknowledged | OpenDeskHardwareKeyboardUnknownAttempt | OpenDeskHardwareKeyboardPendingAttempt | OpenDeskHardwareKeyboardFailure;

  interface OpenDeskHardwareKeyboardTapParams {
    cursor: string;
    usage: number;
    targetPid: number;
    targetWindowId: number;
    targetFocusIdentifier?: string;
    targetInputSource?: string;
  }

  interface OpenDeskHardwareKeyboardAPI {
    getCapabilities(): OpenDeskHardwareKeyboardCapabilities;
    status(params?: Record<string, never>, options?: { timeoutMs?: number }): OpenDeskHardwareKeyboardStatusResult;
    tap(params: OpenDeskHardwareKeyboardTapParams, options?: { timeoutMs?: number }): OpenDeskHardwareKeyboardTapResult;
  }

  const HardwareKeyboard: Readonly<OpenDeskHardwareKeyboardAPI>;
}

export {};

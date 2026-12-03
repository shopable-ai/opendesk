declare global {
  type OpenDeskESP32HIDFailureReason =
    | 'disabled' | 'unsupported' | 'permission_denied' | 'busy' | 'disconnected' | 'driver_unavailable' | 'device_mismatch' | 'stale_cursor' | 'target_changed'
    | 'not_idle' | 'unsupported_firmware' | 'ledger_unavailable' | 'transfer_failed'
    | 'protocol_mismatch' | 'firmware_rejected' | 'cancelled' | 'unavailable';

  interface OpenDeskESP32HIDDeviceStatus {
    readonly connectionFlags: number;
    readonly stuckFlags: number;
    readonly queueDepth: number;
    readonly lastExecutedSequence: number;
  }

  interface OpenDeskESP32HIDAck {
    readonly acknowledgedSequence: number;
    readonly frameHex: string;
    readonly commandAccepted: true;
    readonly commandExecuted: true;
    readonly hidReportSent: true;
    readonly resultCode: 0;
  }

  interface OpenDeskESP32HIDFailure {
    readonly state: OpenDeskESP32HIDFailureReason;
    readonly reason: OpenDeskESP32HIDFailureReason;
    readonly deviceId?: string;
    readonly firmware?: string;
    readonly status?: OpenDeskESP32HIDDeviceStatus;
  }

  interface OpenDeskESP32HIDReady {
    readonly state: 'ready';
    readonly cursor: string;
    readonly deviceId: string;
    readonly firmware: string;
    readonly status: OpenDeskESP32HIDDeviceStatus;
  }

  interface OpenDeskESP32HIDAcknowledged {
    readonly state: 'acknowledged';
    readonly cursor: string;
    readonly deviceId: string;
    readonly firmware: string;
    readonly status: OpenDeskESP32HIDDeviceStatus;
    readonly usage: number;
    readonly sequence: number;
    readonly txMonotonicNs: string;
    readonly release: 'verified';
    readonly ack: OpenDeskESP32HIDAck;
  }

  interface OpenDeskESP32HIDUnknownAttempt {
    readonly state: 'unknown';
    readonly reason: OpenDeskESP32HIDFailureReason;
    readonly deviceId?: string;
    readonly firmware?: string;
    readonly status?: OpenDeskESP32HIDDeviceStatus;
    readonly pendingSequence?: number;
    readonly usage: number;
    readonly sequence: number;
    readonly txMonotonicNs: string;
    readonly release: 'verified' | 'unverified';
    readonly ack?: OpenDeskESP32HIDAck;
  }

  interface OpenDeskESP32HIDPendingAttempt {
    readonly state: 'unknown';
    readonly reason: OpenDeskESP32HIDFailureReason;
    readonly pendingSequence: number;
    readonly deviceId?: string;
    readonly firmware?: string;
    readonly status?: OpenDeskESP32HIDDeviceStatus;
    readonly sequence?: never;
  }

  type OpenDeskESP32HIDUnknown = OpenDeskESP32HIDUnknownAttempt | OpenDeskESP32HIDPendingAttempt;
  type OpenDeskESP32HIDStatusResult = OpenDeskESP32HIDReady | OpenDeskESP32HIDPendingAttempt | OpenDeskESP32HIDFailure;
  type OpenDeskESP32HIDTapResult = OpenDeskESP32HIDAcknowledged | OpenDeskESP32HIDUnknown | OpenDeskESP32HIDFailure;

  interface OpenDeskESP32HIDAPI {
    getCapabilities(): { enabled: boolean; supported: boolean; platform: string; reason?: "disabled" | "unsupported" };
    status(params?: Record<string, never>, options?: { timeoutMs?: number }): OpenDeskESP32HIDStatusResult;
    tap(params: {
      cursor: string;
      usage: number;
      targetPid: number;
      targetWindowId: number;
      targetFocusIdentifier?: string;
      targetInputSource?: string;
    }, options?: { timeoutMs?: number }): OpenDeskESP32HIDTapResult;
  }

  const ESP32HID: Readonly<OpenDeskESP32HIDAPI>;
}

export {};

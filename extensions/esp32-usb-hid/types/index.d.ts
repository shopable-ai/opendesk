declare global {
  type Esp32UsbHidFailureReason =
    | 'busy' | 'disconnected' | 'driver_unavailable' | 'device_mismatch' | 'stale_cursor' | 'target_changed'
    | 'not_idle' | 'unsupported_firmware' | 'ledger_unavailable' | 'transfer_failed'
    | 'protocol_mismatch' | 'firmware_rejected' | 'cancelled' | 'unavailable';

  interface Esp32UsbHidDeviceStatus {
    readonly connectionFlags: number;
    readonly stuckFlags: number;
    readonly queueDepth: number;
    readonly lastExecutedSequence: number;
  }

  interface Esp32UsbHidAck {
    readonly acknowledgedSequence: number;
    readonly frameHex: string;
    readonly commandAccepted: true;
    readonly commandExecuted: true;
    readonly hidReportSent: true;
    readonly resultCode: 0;
  }

  interface Esp32UsbHidFailure {
    readonly state: Esp32UsbHidFailureReason;
    readonly reason: Esp32UsbHidFailureReason;
    readonly deviceId?: string;
    readonly firmware?: string;
    readonly status?: Esp32UsbHidDeviceStatus;
  }

  interface Esp32UsbHidReady {
    readonly state: 'ready';
    readonly cursor: string;
    readonly deviceId: string;
    readonly firmware: string;
    readonly status: Esp32UsbHidDeviceStatus;
  }

  interface Esp32UsbHidAcknowledged {
    readonly state: 'acknowledged';
    readonly cursor: string;
    readonly deviceId: string;
    readonly firmware: string;
    readonly status: Esp32UsbHidDeviceStatus;
    readonly usage: number;
    readonly sequence: number;
    readonly txMonotonicNs: string;
    readonly release: 'verified';
    readonly ack: Esp32UsbHidAck;
  }

  interface Esp32UsbHidUnknownAttempt {
    readonly state: 'unknown';
    readonly reason: Esp32UsbHidFailureReason;
    readonly deviceId?: string;
    readonly firmware?: string;
    readonly status?: Esp32UsbHidDeviceStatus;
    readonly pendingSequence?: number;
    readonly usage: number;
    readonly sequence: number;
    readonly txMonotonicNs: string;
    readonly release: 'verified' | 'unverified';
    readonly ack?: Esp32UsbHidAck;
  }

  interface Esp32UsbHidPendingAttempt {
    readonly state: 'unknown';
    readonly reason: Esp32UsbHidFailureReason;
    readonly pendingSequence: number;
    readonly deviceId?: string;
    readonly firmware?: string;
    readonly status?: Esp32UsbHidDeviceStatus;
    readonly sequence?: never;
  }

  type Esp32UsbHidUnknown = Esp32UsbHidUnknownAttempt | Esp32UsbHidPendingAttempt;
  type Esp32UsbHidStatusResult = Esp32UsbHidReady | Esp32UsbHidPendingAttempt | Esp32UsbHidFailure;
  type Esp32UsbHidTapResult = Esp32UsbHidAcknowledged | Esp32UsbHidUnknown | Esp32UsbHidFailure;

  interface Esp32UsbHidNativeExtension {
    status(params?: Record<string, never>, options?: OpenDeskNativeExtensionCallOptions): Esp32UsbHidStatusResult;
    tap(params: {
      cursor: string;
      usage: number;
      targetPid: number;
      targetWindowId: number;
      targetFocusIdentifier?: string;
      targetInputSource?: string;
    }, options?: OpenDeskNativeExtensionCallOptions): Esp32UsbHidTapResult;
  }

  interface OpenDeskNativeExtensionNamespaceMap {
    readonly esp32UsbHid: Esp32UsbHidNativeExtension;
  }

  interface OpenDeskNativeExtensionPluginById {
    readonly 'org.opendesk.esp32-usb-hid': Esp32UsbHidNativeExtension;
  }
}

export {};

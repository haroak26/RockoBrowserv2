declare module "@novnc/novnc" {
  export interface RfbCredentials {
    username?: string;
    password?: string;
    target?: string;
  }

  export interface RfbOptions {
    credentials?: RfbCredentials;
    shared?: boolean;
    repeaterID?: string;
    wsProtocols?: string[];
  }

  export interface RfbEvent extends Event {
    detail?: {
      clean?: boolean;
      reason?: string;
      status?: { code?: number; text?: string };
    };
  }

  export default class RFB {
    constructor(target: HTMLElement, url: string, options?: RfbOptions);
    viewOnly: boolean;
    scaleViewport: boolean;
    resizeSession: boolean;
    clipViewport: boolean;
    focusOnClick: boolean;
    qualityLevel: number;
    compressionLevel: number;
    disconnect(): void;
    addEventListener(type: string, listener: (event: RfbEvent) => void): void;
    removeEventListener(type: string, listener: (event: RfbEvent) => void): void;
  }
}

import { useMemo, useState } from 'react';

import { Button, Input, toast } from '../ui';
import { Icon } from '../ui/icons';
import {
  fetchDeviceInfo,
  getStoredApiBaseUrl,
  setStoredApiBaseUrl,
  type DeviceInfo,
} from '../../services/apiClient';

type ServerConnectionPanelProps = {
  onConnected?: () => Promise<void>;
};

const presets = [
  {
    id: 'server-web',
    label: '一体机入口',
    url: 'http://192.168.50.2:8080',
  },
  {
    id: 'current-origin',
    label: '当前页面',
    url: window.location.origin,
  },
  {
    id: 'local-api',
    label: '本机 API',
    url: 'http://127.0.0.1:3000',
  },
];

export function ServerConnectionPanel({ onConnected }: ServerConnectionPanelProps) {
  const initialUrl = getStoredApiBaseUrl() || presets[0]!.url;
  const [serverUrl, setServerUrl] = useState(initialUrl);
  const [testing, setTesting] = useState(false);
  const [device, setDevice] = useState<DeviceInfo | undefined>();

  const activePreset = useMemo(
    () => presets.find((preset) => preset.url === serverUrl.trim()),
    [serverUrl],
  );

  const testConnection = async () => {
    const normalized = serverUrl.trim().replace(/\/+$/, '');
    if (!normalized) {
      toast.error('请输入服务器地址');
      return;
    }

    setTesting(true);
    try {
      const nextDevice = await fetchDeviceInfo(normalized);
      setStoredApiBaseUrl(normalized);
      setDevice(nextDevice);
      await onConnected?.();
    } catch (error) {
      setDevice(undefined);
      toast.error(error instanceof Error ? error.message : '连接服务器失败');
    } finally {
      setTesting(false);
    }
  };

  const useCurrentOrigin = () => {
    setServerUrl(window.location.origin);
  };

  return (
    <section className="server-connect" aria-label="服务器连接">
      <div className="server-connect-heading">
        <div>
          <span className="server-connect-kicker">连接方式</span>
          <h2>选择你的玄知服务器</h2>
        </div>
        <span className={`server-connect-state ${device ? 'is-online' : ''}`}>
          {device ? '已保存' : '待连接'}
        </span>
      </div>

      <div className="server-connect-presets" role="list">
        {presets.map((preset) => (
          <Button
            key={preset.id}
            type={activePreset?.id === preset.id ? 'primary' : 'text'}
            className="server-connect-preset"
            onClick={() => setServerUrl(preset.url)}
          >
            {preset.label}
          </Button>
        ))}
      </div>

      <label className="server-connect-field">
        <span>服务器地址</span>
        <Input
          prefix={<Icon name="cloud" />}
          value={serverUrl}
          placeholder="http://<server-lan-ip>:8080"
          onChange={(event) => setServerUrl(event.target.value)}
        />
      </label>

      <div className="server-connect-actions">
        <Button type="primary" loading={testing} onClick={() => void testConnection()}>
          测试并保存
        </Button>
        <Button type="text" onClick={useCurrentOrigin}>
          使用当前页面
        </Button>
      </div>

      {device ? (
        <div className="server-connect-device">
          <strong>{device.name}</strong>
          <span>{device.deviceId} · {device.deploymentMode} · {device.runtime.mode}</span>
          <small>{device.modelProvider.model}</small>
        </div>
      ) : null}
    </section>
  );
}

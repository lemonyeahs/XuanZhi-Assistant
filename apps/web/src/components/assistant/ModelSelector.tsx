import { useEffect, useMemo, useState } from 'react';

import { getModelOptions, probeModels } from '../../services/agentApi';
import type { AgentModelConfig, ModelOptionsResponse, ModelProviderPreset } from '../../types/protocol';
import { Button, Text, toast } from '../ui';
import { Icon } from '../ui/icons';

export type EditableModelConfig = {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  modelVerified?: boolean;
};

type ModelSelectorProps = {
  value: EditableModelConfig;
  currentConfig?: AgentModelConfig;
  onChange: (value: EditableModelConfig) => void;
  compact?: boolean;
};

function normalizeBaseUrl(value: string) {
  return value.trim().replace(/\/+$/, '');
}

function sameProviderEndpoint(value: EditableModelConfig, preset: ModelProviderPreset) {
  return normalizeBaseUrl(value.baseUrl) === normalizeBaseUrl(preset.baseUrl);
}

function applyPreset(current: EditableModelConfig, preset: ModelProviderPreset): EditableModelConfig {
  return {
    ...current,
    provider: preset.provider,
    baseUrl: preset.baseUrl,
    model: preset.modelIds?.length === 1 ? preset.modelIds[0] : '',
    modelVerified: Boolean(preset.modelIds?.length === 1),
  };
}

function fallbackOptions(): ModelOptionsResponse {
  const now = new Date().toISOString();
  const local: ModelProviderPreset = {
    key: 'local-vllm',
    name: '本地 vLLM',
    provider: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:8000/v1',
    model: '',
    description: '暂时无法读取后端探测结果，可手动填写 OpenAI-compatible 地址。',
    requiresApiKey: false,
    category: 'local',
    available: false,
    reason: '模型选项接口不可用',
  };
  return {
    defaultConfig: {
      provider: 'openai-compatible',
      baseUrl: '',
      model: '',
      apiKeyConfigured: false,
      updatedAt: now,
    },
    local,
    presets: [
      local,
      {
        key: 'custom',
        name: 'Custom',
        provider: 'openai-compatible',
        baseUrl: '',
        model: '',
        description: '填入任意 OpenAI-compatible 服务，然后获取模型列表。',
        requiresApiKey: false,
        category: 'custom',
      },
    ],
    updatedAt: now,
  };
}

export function ModelSelector({ value, currentConfig, onChange, compact = false }: ModelSelectorProps) {
  const [options, setOptions] = useState<ModelOptionsResponse>();
  const [loading, setLoading] = useState(true);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string>();
  const [modelIds, setModelIds] = useState<string[]>([]);
  const [verifiedEndpoint, setVerifiedEndpoint] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void getModelOptions()
      .then((next) => {
        if (!cancelled) setOptions(next);
      })
      .catch((error) => {
        if (!cancelled) {
          setOptions(fallbackOptions());
          toast.error(error instanceof Error ? error.message : '加载模型选项失败');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const endpoint = `${value.provider}:${normalizeBaseUrl(value.baseUrl)}`;
    if (verifiedEndpoint !== endpoint) {
      setModelIds([]);
      setProbeError(undefined);
    }
  }, [value.baseUrl, value.provider, verifiedEndpoint]);

  const presets = options?.presets ?? [];
  const activePreset = useMemo(() => presets.find((preset) => sameProviderEndpoint(value, preset)), [presets, value]);
  const selectedEndpoint = `${value.provider}:${normalizeBaseUrl(value.baseUrl)}`;
  const modelListReady = verifiedEndpoint === selectedEndpoint && modelIds.length > 0;
  const requiresApiKey = Boolean(activePreset?.requiresApiKey);
  const canProbe = Boolean(value.provider.trim() && value.baseUrl.trim() && (!requiresApiKey || value.apiKey.trim()));

  async function probe() {
    if (!value.provider.trim() || !value.baseUrl.trim()) {
      toast.error('请先选择供应商或填写 Base URL');
      return;
    }
    if (requiresApiKey && !value.apiKey.trim()) {
      toast.error('该供应商需要先填写 API Key，才能获取真实模型列表');
      return;
    }
    setProbing(true);
    setProbeError(undefined);
    try {
      const result = await probeModels({
        provider: value.provider,
        baseUrl: value.baseUrl,
        apiKey: value.apiKey.trim() || undefined,
      });
      setModelIds(result.modelIds);
      setVerifiedEndpoint(`${result.provider}:${normalizeBaseUrl(result.baseUrl)}`);
      if (result.modelIds.length === 0) {
        setProbeError('接口可访问，但没有返回可选模型。请检查账号权限或服务配置。');
        onChange({ ...value, model: '', modelVerified: false });
      } else if (!result.modelIds.includes(value.model)) {
        onChange({ ...value, model: result.modelIds[0], modelVerified: true });
      } else {
        onChange({ ...value, modelVerified: true });
      }
      toast.warning(result.modelIds.length > 0 ? '模型列表已更新，API Key 可用' : '模型接口可访问，但没有返回模型');
    } catch (error) {
      const message = error instanceof Error ? error.message : '获取模型列表失败';
      setProbeError(message);
      setModelIds([]);
      setVerifiedEndpoint(undefined);
      onChange({ ...value, model: '', modelVerified: false });
      toast.error(message);
    } finally {
      setProbing(false);
    }
  }

  return (
    <div className={compact ? 'model-selector is-compact' : 'model-selector'} aria-busy={loading || probing}>
      <div className="model-current-strip">
        <span className="model-current-icon">
          <Icon name="experiment" />
        </span>
        <span>
          <Text strong>正在使用</Text>
          <Text type="secondary">
            {currentConfig?.model || value.model || options?.defaultConfig.model || '尚未选择模型'}
            {currentConfig?.baseUrl || value.baseUrl ? ` · ${currentConfig?.baseUrl || value.baseUrl}` : ''}
          </Text>
        </span>
        {currentConfig?.apiKeyConfigured ? (
          <span className="model-key-badge">
            <Icon name="check-circle" />
            已保存 Key
          </span>
        ) : null}
      </div>

      <div className="model-preset-grid">
        {presets.map((preset) => {
          const active = activePreset?.key === preset.key;
          const disabled = preset.category === 'local' && preset.available === false;
          return (
            <button
              className={`model-preset ${active ? 'is-active' : ''} ${disabled ? 'is-disabled' : ''}`}
              disabled={disabled}
              key={preset.key}
              type="button"
              onClick={() => onChange(applyPreset(value, preset))}
            >
              <span className="model-preset-head">
                <strong>{preset.name}</strong>
                {preset.category === 'local' ? (
                  <em className={preset.available ? 'is-online' : 'is-offline'}>
                    {preset.available ? '可用' : '未检测到'}
                  </em>
                ) : preset.requiresApiKey ? (
                  <em>需要 Key</em>
                ) : null}
              </span>
              <span>{preset.description}</span>
              {preset.reason ? <small>{preset.reason}</small> : null}
            </button>
          );
        })}
      </div>

      <div className="settings-card model-form-card">
        <label>
          <span>Provider</span>
          <input
            value={value.provider}
            onChange={(event) => onChange({ ...value, provider: event.target.value, model: '', modelVerified: false })}
          />
        </label>
        <label>
          <span>Base URL</span>
          <input
            value={value.baseUrl}
            placeholder="https://api.example.com/v1"
            onChange={(event) => onChange({ ...value, baseUrl: event.target.value, model: '', modelVerified: false })}
          />
        </label>
        <label>
          <span>API Key</span>
          <input
            value={value.apiKey}
            placeholder={currentConfig?.apiKeyConfigured ? '已保存，留空继续使用原 Key' : '本地服务可留空，云供应商请填写'}
            type="password"
            onChange={(event) => onChange({ ...value, apiKey: event.target.value, model: '', modelVerified: false })}
          />
        </label>
        <div className="model-probe-row">
          <Button loading={probing} disabled={!canProbe} onClick={() => void probe()}>
            获取模型
          </Button>
          <Text type="secondary">
            {modelListReady
              ? `已获取 ${modelIds.length} 个模型`
              : requiresApiKey
                ? '填写 API Key 后获取真实模型列表'
                : '点击后从 /models 读取可用模型'}
          </Text>
        </div>
        <label>
          <span>Model</span>
          <select
            disabled={!modelListReady}
            value={modelListReady ? value.model : ''}
            onChange={(event) => onChange({ ...value, model: event.target.value, modelVerified: Boolean(event.target.value) })}
          >
            <option value="">{modelListReady ? '选择模型' : '请先获取模型列表'}</option>
            {modelIds.map((modelId) => (
              <option key={modelId} value={modelId}>{modelId}</option>
            ))}
          </select>
        </label>
        {probeError ? (
          <p className="model-probe-error">
            <Icon name="x-circle" />
            {probeError}
          </p>
        ) : null}
      </div>
    </div>
  );
}

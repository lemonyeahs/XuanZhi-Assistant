import { useEffect, useMemo, useState } from 'react';

import { getModelOptions } from '../../services/agentApi';
import type { AgentModelConfig, ModelOptionsResponse, ModelProviderPreset } from '../../types/protocol';
import { Text, toast } from '../ui';
import { Icon } from '../ui/icons';

export type EditableModelConfig = {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
};

type ModelSelectorProps = {
  value: EditableModelConfig;
  currentConfig?: AgentModelConfig;
  onChange: (value: EditableModelConfig) => void;
  compact?: boolean;
};

function sameModel(a: EditableModelConfig, b: ModelProviderPreset) {
  return a.baseUrl.replace(/\/+$/, '') === b.baseUrl.replace(/\/+$/, '') && a.model === b.model;
}

function applyPreset(current: EditableModelConfig, preset: ModelProviderPreset): EditableModelConfig {
  return {
    ...current,
    provider: preset.provider,
    baseUrl: preset.baseUrl,
    model: preset.modelIds?.[0] || preset.model,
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
    description: '暂时无法读取后端探测结果。',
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
        description: '手动填写 OpenAI-compatible 服务。',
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

  const presets = options?.presets ?? [];
  const activePreset = useMemo(() => presets.find((preset) => sameModel(value, preset)), [presets, value]);
  const modelIds = activePreset?.modelIds?.length ? activePreset.modelIds : undefined;

  return (
    <div className={compact ? 'model-selector is-compact' : 'model-selector'} aria-busy={loading}>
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
          <input value={value.provider} onChange={(event) => onChange({ ...value, provider: event.target.value })} />
        </label>
        <label>
          <span>Base URL</span>
          <input
            value={value.baseUrl}
            placeholder="https://api.example.com/v1"
            onChange={(event) => onChange({ ...value, baseUrl: event.target.value })}
          />
        </label>
        <label>
          <span>Model</span>
          {modelIds ? (
            <select
              value={value.model}
              onChange={(event) => onChange({ ...value, model: event.target.value })}
            >
              {modelIds.map((modelId) => (
                <option key={modelId} value={modelId}>{modelId}</option>
              ))}
            </select>
          ) : (
            <input
              value={value.model}
              placeholder="model-name"
              onChange={(event) => onChange({ ...value, model: event.target.value })}
            />
          )}
        </label>
        <label>
          <span>API Key</span>
          <input
            value={value.apiKey}
            placeholder={currentConfig?.apiKeyConfigured ? '已保存，留空继续使用原 Key' : '本地 vLLM 通常可留空'}
            type="password"
            onChange={(event) => onChange({ ...value, apiKey: event.target.value })}
          />
        </label>
      </div>
    </div>
  );
}

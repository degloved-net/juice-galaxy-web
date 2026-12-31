using System.Collections.Generic;
using System.Runtime.InteropServices;
using UnityEngine;

public class WebAudioDriver : MonoBehaviour
{
#if UNITY_WEBGL && !UNITY_EDITOR
	[DllImport("__Internal")] private static extern void JGAudioForget();
	[DllImport("__Internal")] private static extern void JGAudioRoute(int bypassListener, int bypassZone, int echo, float reverse);
	[DllImport("__Internal")] private static extern void JGAudioSpectrum(float[] samples, int count);
	[DllImport("__Internal")] private static extern void JGAudioEffects(float cutoff, int reverb, float zone, float bath);
#else
	private static void JGAudioForget() { }
	private static void JGAudioRoute(int bypassListener, int bypassZone, int echo, float reverse) { }
	private static void JGAudioSpectrum(float[] samples, int count) { }
	private static void JGAudioEffects(float cutoff, int reverb, float zone, float bath) { }
#endif

	private static readonly AnimationCurve ZoneLevel = AnimationCurve.Linear(0f, -80f, 1f, 0f);

	private AudioListener listener;
	private AudioReverbZone[] zones = new AudioReverbZone[0];
	private AudioSource[] sources = new AudioSource[0];
	private float nextScan;
	private readonly List<AudioSource> finished = new List<AudioSource>();

	internal static readonly Dictionary<AudioSource, float> Reversed = new Dictionary<AudioSource, float>();
	internal static readonly Dictionary<AudioSource, float> Seeks = new Dictionary<AudioSource, float>();

	[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
	private static void Init()
	{
		ZoneLevel.keys = System.Array.ConvertAll(new[]
		{
			new Vector2(0f, -80f), new Vector2(0.013f, -45f), new Vector2(0.218f, -29.42f), new Vector2(0.511f, -17.79f),
			new Vector2(0.8045f, -10.74f), new Vector2(0.902f, -5.49f), new Vector2(0.951f, -2.86f), new Vector2(0.98f, -1.1f), new Vector2(1f, 0f)
		}, p => new Keyframe(p.x, p.y));
		for (int i = 0; i < ZoneLevel.length; i++)
		{
			AnimationCurveTangents(i);
		}
		DontDestroyOnLoad(new GameObject("WebAudio", typeof(WebAudioDriver)));
	}

	private static void AnimationCurveTangents(int i)
	{
		Keyframe key = ZoneLevel[i];
		if (i > 0) key.inTangent = (key.value - ZoneLevel[i - 1].value) / (key.time - ZoneLevel[i - 1].time);
		if (i < ZoneLevel.length - 1) key.outTangent = (ZoneLevel[i + 1].value - key.value) / (ZoneLevel[i + 1].time - key.time);
		ZoneLevel.MoveKey(i, key);
	}

	private void LateUpdate()
	{
		if (Time.unscaledTime >= nextScan || listener == null || !listener.isActiveAndEnabled)
		{
			nextScan = Time.unscaledTime + 0.5f;
			foreach (AudioListener candidate in FindObjectsOfType<AudioListener>())
			{
				if (candidate.isActiveAndEnabled) listener = candidate;
			}
			zones = FindObjectsOfType<AudioReverbZone>();
			sources = FindObjectsOfType<AudioSource>();
		}
		finished.Clear();
		foreach (KeyValuePair<AudioSource, float> seek in Seeks)
		{
			if (seek.Key == null) finished.Add(seek.Key);
			else if (seek.Key.isPlaying)
			{
				seek.Key.time = seek.Value;
				finished.Add(seek.Key);
			}
		}
		foreach (AudioSource source in finished) Seeks.Remove(source);
		finished.Clear();
		foreach (KeyValuePair<AudioSource, float> reversed in Reversed)
		{
			if (reversed.Key == null) finished.Add(reversed.Key);
			else if (reversed.Key.isPlaying) Route(reversed.Key);
		}
		foreach (AudioSource source in finished) Reversed.Remove(source);
		foreach (AudioSource source in sources)
		{
			if (source != null && source.isPlaying && IsSpecial(source)) Route(source);
		}
		if (listener == null)
		{
			return;
		}

		float player = 0f;
		float bath = 0f;
		foreach (AudioReverbZone zone in zones)
		{
			if (zone == null || !zone.isActiveAndEnabled) continue;
			float distance = Vector3.Distance(zone.transform.position, listener.transform.position);
			float weight = 1f - Mathf.InverseLerp(zone.minDistance, zone.maxDistance, distance);
			if (zone.reverbPreset == AudioReverbPreset.User) player += weight;
			else bath = Mathf.Max(bath, weight);
		}
		float level = player > 0f ? Mathf.Pow(10f, ZoneLevel.Evaluate(Mathf.Min(1f, player)) / 20f) : 0f;

		AudioLowPassFilter lowPass = listener.GetComponent<AudioLowPassFilter>();
		AudioReverbFilter reverb = listener.GetComponent<AudioReverbFilter>();
		JGAudioEffects(
			lowPass != null && lowPass.enabled ? lowPass.cutoffFrequency : 0f,
			reverb == null || !reverb.enabled ? 0 : reverb.reverbPreset == AudioReverbPreset.Underwater ? 1 : 2,
			level * (1f - bath), bath);
	}

	private static bool IsSpecial(AudioSource source)
	{
		return source.bypassListenerEffects || source.bypassReverbZones || source.outputAudioMixerGroup != null;
	}

	private static void Route(AudioSource source)
	{
		Reversed.TryGetValue(source, out float reverse);
		Select(source);
		JGAudioRoute(source.bypassListenerEffects ? 1 : 0, source.bypassReverbZones ? 1 : 0, source.outputAudioMixerGroup != null ? 1 : 0, reverse);
	}

	private static void Select(AudioSource source)
	{
		float pitch = source.pitch;
		JGAudioForget();
		source.pitch = pitch + 0.001f;
		source.pitch = pitch;
	}

	internal static void Spectrum(AudioSource source, float[] samples)
	{
		Select(source);
		JGAudioSpectrum(samples, samples.Length);
	}
}

public static class WebAudio
{
	public static void SetPitch(this AudioSource source, float pitch)
	{
		if (pitch < 0f)
		{
			WebAudioDriver.Reversed[source] = pitch;
			source.pitch = 0f;
		}
		else
		{
			WebAudioDriver.Reversed.Remove(source);
			source.pitch = pitch;
		}
	}

	public static float GetPitch(this AudioSource source)
	{
		return WebAudioDriver.Reversed.TryGetValue(source, out float pitch) ? pitch : source.pitch;
	}

	public static void SetTime(this AudioSource source, float time)
	{
		if (source.isPlaying) source.time = time;
		else WebAudioDriver.Seeks[source] = time;
	}

	public static bool AtStart(this AudioSource source)
	{
		return !source.isPlaying && !AudioListener.pause || source.GetPitch() >= 0f && source.time <= 0f;
	}

	public static void WebSpectrum(this AudioSource source, float[] samples, int channel, FFTWindow window)
	{
		if (source.isPlaying) WebAudioDriver.Spectrum(source, samples);
		else System.Array.Clear(samples, 0, samples.Length);
	}
}

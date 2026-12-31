using System;
using System.IO;
using System.Runtime.InteropServices;
using UnityEngine;

public static class WebApp
{
#if UNITY_WEBGL && !UNITY_EDITOR
	[DllImport("__Internal")] private static extern void JGSyncFiles();
	[DllImport("__Internal")] private static extern string JGBlobUrl(string path);
	[DllImport("__Internal")] private static extern int JGWeakDevice();

	public static string dataPath => "/game/Juice Galaxy_Data";

	public static void SyncFiles() => JGSyncFiles();

	public static string FileUrl(string path) => JGBlobUrl(Path.GetFullPath(path));

	public static readonly int BlurScale = JGWeakDevice() != 0 ? 2 : 1;
#else
	public static string dataPath => Application.dataPath;
	public static void SyncFiles() { }
	public static string FileUrl(string path) => path;
	public const int BlurScale = 1;
#endif

	public static Resolution[] Resolutions => new[]
	{
		new Resolution { width = Mathf.Max(640, Screen.width), height = Mathf.Max(480, Screen.height), refreshRate = 60 }
	};

	public static float MouseScale => 0.25f / Screen.currentResolution.width;
	public static Vector2 MouseScroll => Input.mouseScrollDelta * 0.5f;

	public static void PortCredit(RectTransform corner)
	{
		corner.anchorMin = corner.anchorMax = corner.pivot = new Vector2(0f, 1f);
		corner.anchoredPosition = Vector2.zero;
		corner.SetSizeWithCurrentAnchors(RectTransform.Axis.Horizontal, 420f);
		corner.SetSizeWithCurrentAnchors(RectTransform.Axis.Vertical, 80f);
		DynaGUI.DG_Data rows = new DynaGUI.DG_Data();
		rows.InitGrid(1, 2);
		DynaGUI.DG_ElementData version = rows.GetElement(0, 0);
		version.type = "text";
		version.args = new[] { "<b>Web Port Version 0</b>", "32" };
		version.postGen.Add((RectTransform trans) =>
		{
			var text = trans.GetComponent<TMPro.TextMeshProUGUI>();
			text.alignment = TMPro.TextAlignmentOptions.MidlineLeft;
			text.enableWordWrapping = false;
		});
		DynaGUI.DG_ElementData author = rows.GetElement(1, 0);
		author.type = "bigbutton";
		author.args = new[] { "<b>Port by Cirsius</b>", "32" };
		author.postGen.Add((RectTransform trans) =>
		{
			float width = trans.GetComponentInChildren<TMPro.TextMeshProUGUI>().preferredWidth + 16f;
			trans.anchorMin = trans.anchorMax = trans.pivot = new Vector2(0f, 0.5f);
			trans.anchoredPosition = Vector2.zero;
			trans.SetSizeWithCurrentAnchors(RectTransform.Axis.Horizontal, width);
			trans.SetSizeWithCurrentAnchors(RectTransform.Axis.Vertical, 40f);
			trans.GetComponent<UnityEngine.UI.Button>().onClick.AddListener(() => Application.OpenURL("https://cirsius.net"));
		});
		MyGUI.self.dynaGUI.Generate(rows, corner);
	}

	public static void GitHubButton(DynaGUI.DG_ElementData element, string fontSize)
	{
		element.type = "bigbutton";
		element.args = new[] { "GitHub", fontSize };
		element.postGen.Add((RectTransform trans) => trans.GetComponent<UnityEngine.UI.Button>().onClick.AddListener(
			() => Application.OpenURL("https://github.com/degloved-net/juice-galaxy-web")));
	}

	private static bool cursorWasLocked;

	public static void CursorLockChanged() => cursorWasLocked = false;

	public static bool CursorLockLost()
	{
		if (Cursor.lockState == CursorLockMode.Locked)
		{
			cursorWasLocked = true;
			return false;
		}
		bool lost = cursorWasLocked;
		cursorWasLocked = false;
		return lost;
	}
}

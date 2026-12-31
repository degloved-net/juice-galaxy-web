using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using FullSerializer;
using UnityEngine;
using UnityEngine.UI;

public static class WebSaves
{
#if UNITY_WEBGL && !UNITY_EDITOR
	[DllImport("__Internal")] private static extern void JGDownload(string path);
	[DllImport("__Internal")] private static extern void JGAlert(string message);
#else
	private static void JGDownload(string path) { }
	private static void JGAlert(string message) => Debug.LogWarning(message);
#endif

	private static string PathOf(string playerName) => Path.Combine(SaveLoad.saveFilesDirectory, playerName + ".json");

	public static void ExportButton(DynaGUI.DG_ElementData element)
	{
		MakeButton(element, "button", new[] { "<b>Export</b>" }, () => JGDownload(PathOf(GameVals.save.playerName)));
	}

	public static void ImportButton(DynaGUI.DG_ElementData element, DynaTitleMenu menu)
	{
		MakeButton(element, "button", new[] { "<b>Import</b>" }, () => Pick(menu));
	}

	public static void BigImportButton(DynaGUI.DG_ElementData element, string fontSize, DynaTitleMenu menu)
	{
		MakeButton(element, "bigbutton", new[] { "Import", fontSize }, () => Pick(menu));
	}

	private static void MakeButton(DynaGUI.DG_ElementData element, string type, string[] args, Action action)
	{
		element.type = type;
		if (type == "button")
		{
			element.align = "stretch";
		}
		element.args = args;
		element.postGen.Add((RectTransform trans) => trans.GetComponent<Button>().onClick.AddListener(() => action()));
	}

	private static void Pick(DynaTitleMenu menu)
	{
		WebFilePicker.Open("/tmp", ".json,application/json", (string[] paths) =>
		{
			string text = File.ReadAllText(paths[0]);
			File.Delete(paths[0]);
			Import(text, menu);
		});
	}

	private static void Import(string text, DynaTitleMenu menu)
	{
		FuzzySave current = GameVals.save;
		FuzzySave save = Parse(text);
		if (save == null)
		{
			JGAlert("That file is not a Juice Galaxy save.");
			return;
		}
		string name = string.Concat(save.playerName.Split('/', '\\', '\0')).TrimStart('.');
		save.playerName = name;
		for (int i = 2; File.Exists(PathOf(save.playerName)); i++)
		{
			save.playerName = $"{name} {i}";
		}
		GameVals.save = save;
		SaveLoad.Save();
		var saves = SaveLoad.Load();
		FuzzySave imported = saves.FirstOrDefault(s => s != null && s.playerName == save.playerName);
		if (imported == null)
		{
			File.Delete(PathOf(save.playerName));
			WebApp.SyncFiles();
			GameVals.save = current;
			JGAlert("The game cannot read that save.");
			return;
		}
		if (menu == null)
		{
			GameVals.save = current;
			return;
		}
		GameVals.save = imported;
		menu.saves = saves;
		Player.self.UpdateFromSave(imported);
		Story.self.InitWeapon();
		menu.ShowLoadGame();
	}

	private static FuzzySave Parse(string text)
	{
		try
		{
			FuzzySave save = new FuzzySave();
			if (fsJsonParser.Parse(text, out fsData data).Succeeded && data.IsDictionary
				&& data.AsDictionary.ContainsKey("playerStats")
				&& SaveLoad.serializer.TryDeserialize(data, ref save).Succeeded
				&& !string.IsNullOrWhiteSpace(save.playerName) && !string.IsNullOrEmpty(save.gameVersion)
				&& Application.CanStreamedLevelBeLoaded(save.sceneName))
			{
				return save;
			}
		}
		catch (Exception e)
		{
			Debug.Log(e.Message);
		}
		return null;
	}
}
